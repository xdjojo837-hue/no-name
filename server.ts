import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { Modality, type LiveServerMessage } from '@google/genai';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  requireFirebaseAuth,
  verifyFirebaseIdToken,
  type AuthenticatedRequest,
} from './server/auth.ts';
import {
  getAi,
  getAudioAi,
  getDecisionsAi,
  getLiveAi,
  getMediaBetaAi,
  hasGeminiApiKey,
  mapGeminiError,
} from './server/gemini.ts';
import { parseModelJson, resolveEffectiveDocMime } from './server/utils.ts';

function getCliArg(name: string): string | undefined {
  const flag = `--${name}`;
  const prefix = `${flag}=`;
  for (let i = 2; i < process.argv.length; i += 1) {
    const arg = process.argv[i];
    if (arg === flag && i + 1 < process.argv.length) {
      return process.argv[i + 1];
    }
    if (arg.startsWith(prefix)) {
      return arg.slice(prefix.length);
    }
  }
  return undefined;
}

const rawPort = getCliArg('port') ?? process.env.PORT ?? '3000';
const parsedPort = Number(rawPort);
const PORT = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535 ? parsedPort : 3000;
const HOST = getCliArg('host') ?? process.env.HOST ?? '0.0.0.0';
const IS_PROD = process.env.NODE_ENV === 'production';

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));

// Track ownership of Lyria music interaction IDs for multi-turn edits
const musicInteractionOwners = new Map<string, string>();
function recordMusicOwner(interactionId: string, uid: string): void {
  musicInteractionOwners.set(interactionId, uid);
  if (musicInteractionOwners.size > 500) {
    const oldest = musicInteractionOwners.keys().next();
    if (!oldest.done) musicInteractionOwners.delete(oldest.value);
  }
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (resolveEffectiveDocMime(file.originalname, file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Unsupported file format. Allowed: PDF, DOCX, XLSX, PPTX, PNG, JPG, WEBP, TXT.'));
    }
  },
});

function safeWsSend(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState !== 1) return;
  try {
    ws.send(JSON.stringify(payload));
  } catch {
    // ignore send errors on closing sockets
  }
}

function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

const ALLOWED_VOICES = new Set(['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr']);

// ---- Health ----
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, geminiConfigured: hasGeminiApiKey(), timestamp: new Date().toISOString() });
});

// ---- 1. Gemini Decision 2: Calibrated Task Triage & Rubric Scoring ----
app.post('/api/gemini/decide', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const body = req.body as {
      title?: unknown;
      description?: unknown;
      dueDate?: unknown;
      estimatedMinutes?: unknown;
      subjectNames?: unknown;
    };
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 200) : '';
    const description = typeof body.description === 'string' ? body.description.trim().slice(0, 3000) : '';
    const dueDate = typeof body.dueDate === 'string' ? body.dueDate.trim().slice(0, 20) : '';
    const estimatedMinutes =
      typeof body.estimatedMinutes === 'number' && Number.isFinite(body.estimatedMinutes)
        ? Math.max(0, Math.min(10000, Math.round(body.estimatedMinutes)))
        : 0;
    const subjectNames = Array.isArray(body.subjectNames)
      ? body.subjectNames
          .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
          .slice(0, 30)
          .map((s) => s.trim().slice(0, 100))
      : [];

    if (!title) {
      res.status(400).json({ error: 'Assignment title is required for triage.' });
      return;
    }

    const payload = {
      todayBangkok: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' }),
      title,
      description,
      dueDate: dueDate || 'none',
      estimatedMinutes,
    };

    const complexityCriteria = [
      'Level 0 — Quick routine item (under 15 minutes, single step, minimal prep).',
      'Level 1 — Straightforward task (single sitting, standard worksheet or short reading).',
      'Level 2 — Moderate effort (1–3 hours, multiple steps or problem sets).',
      'Level 3 — Substantial deliverable (half day+, research, drafting, or lab analysis).',
      'Level 4 — Major capstone or exam (multi-day preparation, synthesis, high cognitive load).',
    ];

    const questions: Record<string, Record<string, unknown>> = {
      needs_subtasks: {
        type: 'noul',
        instructions: 'Should a student break this assignment into multiple smaller subtasks?',
        criteria: {
          true_description: 'Multi-step work such as a report, lab, project, presentation, or major exam review.',
          false_description: 'A single atomic action like submitting a form, reading a few pages, or a quick exercise.',
        },
      },
      high_grade_impact: {
        type: 'noul',
        instructions: 'Does this assignment appear to be a high-stakes or heavily weighted academic milestone?',
        criteria: {
          true_description: 'Midterm, final exam, major thesis/report, lab assessment, or capstone project.',
          false_description: 'Routine daily homework, practice sheet, minor reading, or personal reminder.',
        },
      },
      suggested_type: {
        type: 'choice',
        instructions: 'Which assignment category best fits this item?',
        criteria: {
          exam: 'Quiz, test, midterm, final exam, or exam preparation.',
          homework: 'Regular assigned exercises, problem sets, or worksheets.',
          lab: 'Laboratory experiment, practical, or lab report.',
          other: 'Administrative task or anything outside the listed categories.',
          project: 'Multi-part project, essay, research paper, or presentation.',
          reading: 'Textbook chapter, article, or literature reading.',
        },
      },
      suggested_priority: {
        type: 'choice',
        instructions: 'Considering deadline proximity relative to todayBangkok, effort, and stakes, what priority should this have?',
        criteria: {
          high: 'Urgent deadline (overdue or within ~2 days) or high-stakes heavy deliverable due soon.',
          low: 'Distant deadline or light, low-stakes task.',
          medium: 'Standard upcoming assignment due within the next week with moderate effort.',
        },
      },
      complexity_rubric: {
        type: 'score',
        instructions: 'Rate the academic complexity and preparation effort of this assignment.',
        criteria: complexityCriteria,
      },
    };

    const subjectKeyToName: Record<string, string> = {};
    if (subjectNames.length >= 2) {
      const subjectCriteria: Record<string, string> = {};
      subjectNames.forEach((name, idx) => {
        const key = `subject_${String(idx).padStart(2, '0')}`;
        subjectCriteria[key] = `Belongs to the course "${name}".`;
        subjectKeyToName[key] = name;
      });
      subjectCriteria.other = 'Does not clearly match any listed subject.';
      questions.suggested_subject = {
        type: 'choice',
        instructions: 'Which of the student’s subjects does this assignment most likely belong to?',
        criteria: subjectCriteria,
      };
    }

    const decisionsAi = getDecisionsAi();
    const result = await decisionsAi.decisions.create({
      model: 'gemini-decision-2',
      input: [{ type: 'text', text: JSON.stringify(payload) }],
      questions: questions as never,
    });

    if (!result.answers) {
      res.status(400).json({ error: 'The assignment could not be evaluated due to content restrictions.' });
      return;
    }

    res.json({
      answers: result.answers,
      complexityCriteria,
      subjectKeyToName,
    });
  } catch (err) {
    const mapped = mapGeminiError(err);
    res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
  }
});

// ---- 2. Gemini 4 Hydrogen: Document & File Analyzer ----
app.post(
  '/api/gemini/analyze-doc',
  requireFirebaseAuth,
  (req, res, next) => {
    upload.single('file')(req, res, (err) => {
      if (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid file upload.' });
        return;
      }
      next();
    });
  },
  async (req: AuthenticatedRequest, res) => {
    try {
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Please select a file to analyze.' });
        return;
      }
      const mode = req.body?.mode === 'qa' ? 'qa' : 'summary';
      const question = typeof req.body?.question === 'string' ? req.body.question.trim().slice(0, 1000) : '';
      const language = req.body?.language === 'th' ? 'th' : 'en';

      if (mode === 'qa' && !question) {
        res.status(400).json({ error: 'Please enter a question about the document.' });
        return;
      }

      const ai = getAi();
      const langNote = language === 'th' ? 'Respond in clear Thai.' : 'Respond in clear English.';
      const contentBlocks: Array<Record<string, unknown>> = [];

      const effectiveMime = resolveEffectiveDocMime(file.originalname, file.mimetype);
      if (!effectiveMime) {
        res.status(400).json({ error: 'Unsupported file format. Allowed: PDF, DOCX, XLSX, PPTX, PNG, JPG, WEBP, TXT.' });
        return;
      }

      if (effectiveMime === 'text/plain') {
        const textBody = file.buffer.toString('utf8').slice(0, 100_000);
        contentBlocks.push({ type: 'text', text: `Document filename: ${file.originalname}\n\n${textBody}` });
      } else {
        const base64 = file.buffer.toString('base64');
        const blockType = effectiveMime.startsWith('image/') ? 'image' : 'document';
        contentBlocks.push({
          type: blockType,
          mime_type: effectiveMime,
          data: base64,
        });
      }

      if (mode === 'summary') {
        contentBlocks.push({
          type: 'text',
          text: `Analyze this academic file ("${file.originalname}") accurately using only information grounded in the file. ${langNote} Extract a concise summary, key points, any explicit deadlines/dates (use YYYY-MM-DD if stated, otherwise empty string), and practical subtasks if it is an assignment prompt.`,
        });

        const interaction = await ai.interactions.create({
          model: 'gemini-4-hydrogen',
          input: contentBlocks as never,
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                title: { type: 'string', description: 'Short suggested title for the document.' },
                summary: { type: 'string', description: 'Concise 2-4 sentence overview grounded in the document.' },
                keyPoints: {
                  type: 'array',
                  items: { type: 'string' },
                  description: '5 to 8 crisp bullet points of essential facts, definitions, or instructions.',
                },
                extractedDeadlines: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      title: { type: 'string' },
                      dueDate: { type: 'string', description: 'YYYY-MM-DD if explicit in the file, else empty string.' },
                      notes: { type: 'string' },
                    },
                    required: ['title', 'dueDate', 'notes'],
                  },
                },
                suggestedSubtasks: {
                  type: 'array',
                  items: { type: 'string' },
                  description: 'Up to 6 concrete actionable study steps based on the document.',
                },
              },
              required: ['title', 'summary', 'keyPoints', 'extractedDeadlines', 'suggestedSubtasks'],
            },
          },
        });

        const parsedJson = parseModelJson<Record<string, unknown>>(interaction.output_text);
        if (!parsedJson.ok || !parsedJson.value || typeof parsedJson.value !== 'object' || Array.isArray(parsedJson.value)) {
          res.status(502).json({ error: 'Could not parse the document summary response. Please try again.' });
          return;
        }
        res.json({ mode: 'summary', fileName: file.originalname, result: parsedJson.value });
        return;
      }

      contentBlocks.push({
        type: 'text',
        text: `Answer the following question strictly based on the attached file ("${file.originalname}"). If the file does not contain the answer, say so clearly. ${langNote}\n\nQuestion: ${question}`,
      });

      const interaction = await ai.interactions.create({
        model: 'gemini-4-hydrogen',
        input: contentBlocks as never,
        store: false,
      });

      res.json({
        mode: 'qa',
        fileName: file.originalname,
        answer: interaction.output_text ?? 'No response generated.',
      });
    } catch (err) {
      const mapped = mapGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  },
);

// ---- 3. Gemini 4 Hydrogen + Google Search Grounding ----
app.post('/api/gemini/search', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const body = req.body as { query?: unknown; subjectContext?: unknown; language?: unknown };
    const query = typeof body.query === 'string' ? body.query.trim().slice(0, 1000) : '';
    const subjectContext = typeof body.subjectContext === 'string' ? body.subjectContext.trim().slice(0, 120) : '';
    const language = body.language === 'th' ? 'th' : 'en';

    if (!query) {
      res.status(400).json({ error: 'Please enter a research question.' });
      return;
    }

    const ai = getAi();
    const systemInstruction = `You are a calm, accurate academic research assistant for high school and university students. Provide well-structured Markdown answers grounded in current web search results. ${
      language === 'th' ? 'Respond in clear Thai.' : 'Respond in clear English.'
    }${subjectContext ? ` Subject context: ${subjectContext}.` : ''}`;

    const interaction = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      input: query,
      system_instruction: systemInstruction,
      tools: [{ type: 'google_search' }],
      store: false,
    });

    const sourceMap = new Map<string, { url: string; title: string }>();
    for (const step of interaction.steps ?? []) {
      if (step.type === 'model_output') {
        for (const block of step.content ?? []) {
          if (block.type === 'text') {
            for (const ann of block.annotations ?? []) {
              if (ann.type === 'url_citation' && typeof ann.url === 'string' && isSafeHttpUrl(ann.url)) {
                if (!sourceMap.has(ann.url)) {
                  sourceMap.set(ann.url, {
                    url: ann.url,
                    title: typeof ann.title === 'string' && ann.title.trim() ? ann.title.trim() : ann.url,
                  });
                }
              }
            }
          }
        }
      }
    }

    res.json({
      text: interaction.output_text ?? '',
      sources: Array.from(sourceMap.values()).slice(0, 12),
    });
  } catch (err) {
    const mapped = mapGeminiError(err);
    res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
  }
});

// ---- 4. Gemini 4 Carbon: High Thinking Mode ----
app.post('/api/gemini/think', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const body = req.body as { prompt?: unknown; subjectContext?: unknown; language?: unknown };
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 6000) : '';
    const subjectContext = typeof body.subjectContext === 'string' ? body.subjectContext.trim().slice(0, 120) : '';
    const language = body.language === 'th' ? 'th' : 'en';

    if (!prompt) {
      res.status(400).json({ error: 'Please enter a complex problem or question.' });
      return;
    }

    const ai = getAi();
    const systemInstruction = `You are a rigorous university tutor guiding a student step by step through complex reasoning (mathematics, science proofs, coding, essay synthesis, or study planning). Explain clearly in Markdown with logical steps. ${
      language === 'th' ? 'Respond in clear Thai.' : 'Respond in clear English.'
    }${subjectContext ? ` Subject context: ${subjectContext}.` : ''}`;

    // Explicitly do NOT set max_output_tokens per high-thinking specification
    const interaction = await ai.interactions.create({
      model: 'gemini-4-carbon',
      input: prompt,
      system_instruction: systemInstruction,
      generation_config: {
        thinking_level: 'high',
      },
      store: false,
    });

    const thoughtParts: string[] = [];
    for (const step of interaction.steps ?? []) {
      if (step.type === 'thought' && Array.isArray(step.summary)) {
        const text = step.summary
          .filter((c): c is { type: 'text'; text: string } => c.type === 'text' && typeof c.text === 'string')
          .map((c) => c.text)
          .join('');
        if (text.trim()) thoughtParts.push(text.trim());
      }
    }

    res.json({
      text: interaction.output_text ?? '',
      thoughtSummary: thoughtParts.join('\n\n'),
    });
  } catch (err) {
    const mapped = mapGeminiError(err);
    res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
  }
});

// ---- 5. Gemini 3.8 TTS: Single-Speaker Narration & Two-Speaker Study Podcast ----
app.post('/api/gemini/tts', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const body = req.body as {
      text?: unknown;
      mode?: unknown;
      voice?: unknown;
      language?: unknown;
    };
    const text = typeof body.text === 'string' ? body.text.trim().slice(0, 4500) : '';
    const mode = body.mode === 'dialogue' ? 'dialogue' : 'single';
    const voice = typeof body.voice === 'string' && ALLOWED_VOICES.has(body.voice) ? body.voice : 'Kore';
    const language = body.language === 'th' ? 'th' : 'en';

    if (!text) {
      res.status(400).json({ error: 'Please provide text to convert to speech.' });
      return;
    }

    const audioAi = getAudioAi();

    if (mode === 'single') {
      const interaction = await audioAi.interactions.create({
        model: 'gemini-3.8-flash-lite-tts',
        input: [
          {
            type: 'text',
            text,
            annotations: [
              {
                type: 'speech_metadata',
                style: 'Calm, clear, articulate study narrator with steady pacing',
              },
            ],
          },
        ] as never,
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [
            {
              language: language === 'th' ? 'th-TH' : 'en-US',
              voice,
            },
          ],
        } as never,
        store: false,
      });

      const audio = interaction.output_audio;
      if (!audio?.data) {
        res.status(502).json({ error: 'No audio was returned by the speech service.' });
        return;
      }
      // Unary Gemini 3.8 TTS returns a complete WAV file (RIFF header included). Serve raw bytes.
      const wavBuffer = Buffer.from(audio.data, 'base64');
      res.setHeader('Content-Type', 'audio/wav');
      res.setHeader('Content-Length', String(wavBuffer.length));
      res.send(wavBuffer);
      return;
    }

    // Two-speaker study podcast overview using gemini-4-hydrogen -> gemini-3.8-flash-tts
    const ai = getAi();
    const scriptInteraction = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      input: `Convert these student study notes into a concise, engaging 6-to-8 line two-speaker study recap between Alex (warm host) and Sam (curious study partner). Keep total length under 220 words. ${
        language === 'th' ? 'Write the dialogue in natural Thai.' : 'Write the dialogue in natural English.'
      }\n\nNotes:\n${text.slice(0, 3000)}`,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              speaker: { type: 'string', enum: ['Alex', 'Sam'] },
              line: { type: 'string' },
            },
            required: ['speaker', 'line'],
          },
        },
      },
    });

    const parsedScript = parseModelJson<Array<{ speaker?: unknown; line?: unknown }>>(scriptInteraction.output_text);
    const rawLines = parsedScript.ok && Array.isArray(parsedScript.value) ? parsedScript.value : [];
    const validLines = rawLines
      .filter(
        (l): l is { speaker: 'Alex' | 'Sam'; line: string } =>
          Boolean(l) &&
          typeof l === 'object' &&
          (l.speaker === 'Alex' || l.speaker === 'Sam') &&
          typeof l.line === 'string' &&
          l.line.trim().length > 0,
      )
      .slice(0, 10);

    if (validLines.length === 0) {
      res.status(502).json({ error: 'Could not prepare the study dialogue script.' });
      return;
    }

    const ttsInteraction = await audioAi.interactions.create({
      model: 'gemini-3.8-flash-tts',
      input: validLines.map((l) => ({
        type: 'text',
        text: `${l.speaker}: ${l.line.trim()}`,
        annotations: [
          {
            type: 'speech_metadata',
            speaker: l.speaker,
            style:
              l.speaker === 'Alex'
                ? 'Warm, encouraging university study host'
                : 'Curious, thoughtful, articulate study partner',
          },
        ],
      })) as never,
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: {
          speakers: [
            { speaker: 'Alex', voice: 'Puck' },
            { speaker: 'Sam', voice: 'Kore' },
          ],
        },
      } as never,
      store: false,
    });

    const audio = ttsInteraction.output_audio;
    if (!audio?.data) {
      res.status(502).json({ error: 'No dialogue audio was returned.' });
      return;
    }
    const wavBuffer = Buffer.from(audio.data, 'base64');
    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Content-Length', String(wavBuffer.length));
    res.send(wavBuffer);
  } catch (err) {
    const mapped = mapGeminiError(err);
    res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
  }
});

// ---- 6. Lyria 4: Custom Instrumental Focus Music (with multi-turn edit) ----
app.post('/api/gemini/music', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const uid = req.authUser!.uid;
    const body = req.body as {
      prompt?: unknown;
      format?: unknown;
      previousInteractionId?: unknown;
    };
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 600) : '';
    const format = body.format === 'wav' ? 'wav' : 'mp3';
    const previousInteractionId =
      typeof body.previousInteractionId === 'string' && body.previousInteractionId.trim().length > 0
        ? body.previousInteractionId.trim().slice(0, 200)
        : undefined;

    if (!prompt) {
      res.status(400).json({ error: 'Please describe the focus music mood or instruments.' });
      return;
    }

    if (previousInteractionId) {
      const owner = musicInteractionOwners.get(previousInteractionId);
      if (owner !== uid) {
        res.status(403).json({ error: 'You can only edit tracks created in your own session.' });
        return;
      }
    }

    const mediaBetaAi = getMediaBetaAi();
    const requestPayload: Record<string, unknown> = {
      model: 'lyria-4',
      input: previousInteractionId
        ? prompt
        : `Purely instrumental focus study track, no vocals. ${prompt}`,
    };
    if (previousInteractionId) {
      requestPayload.previous_interaction_id = previousInteractionId;
    }
    if (format === 'wav') {
      requestPayload.response_format = { type: 'audio', mime_type: 'audio/wav' };
    }

    const interaction = await mediaBetaAi.interactions.create(requestPayload as never);
    const generatedAudio = interaction.output_audio;
    if (!generatedAudio?.data) {
      res.status(502).json({ error: `No audio returned (${interaction.status ?? 'unknown'}).` });
      return;
    }

    if (interaction.id) {
      recordMusicOwner(interaction.id, uid);
      res.setHeader('X-Interaction-Id', interaction.id);
    }

    const mimeType = generatedAudio.mime_type || (format === 'wav' ? 'audio/wav' : 'audio/mpeg');
    const audioBuffer = Buffer.from(generatedAudio.data, 'base64');
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Content-Length', String(audioBuffer.length));
    res.send(audioBuffer);
  } catch (err) {
    const mapped = mapGeminiError(err);
    res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
  }
});

// ---- HTTP Server & WebSocket Bridge for Gemini 4 Live ----
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 });

server.on('upgrade', (request, socket, head) => {
  const urlPath = (request.url ?? '').split('?')[0];
  if (urlPath === '/live') {
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  } else {
    socket.destroy();
  }
});

wss.on('connection', (clientWs: WebSocket) => {
  let authenticated = false;
  let session: Awaited<ReturnType<ReturnType<typeof getLiveAi>['live']['connect']>> | null = null;
  let closing = false;

  const authTimer = setTimeout(() => {
    if (!authenticated && !closing) {
      safeWsSend(clientWs, { type: 'error', error: 'Authentication timed out.' });
      try {
        clientWs.close(1008, 'Auth timeout');
      } catch {
        // ignore close error
      }
    }
  }, 8000);

  const cleanup = () => {
    if (closing) return;
    closing = true;
    clearTimeout(authTimer);
    if (session) {
      try {
        session.close();
      } catch {
        // ignore close errors
      }
      session = null;
    }
  };

  clientWs.on('close', cleanup);
  clientWs.on('error', cleanup);

  clientWs.on('message', async (raw) => {
    if (closing) return;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(raw.toString()) as Record<string, unknown>;
    } catch {
      return;
    }

    if (!authenticated) {
      if (parsed.type !== 'auth' || typeof parsed.idToken !== 'string') {
        safeWsSend(clientWs, { type: 'error', error: 'First message must authenticate.' });
        try {
          clientWs.close(1008, 'Unauthorized');
        } catch {
          // ignore
        }
        return;
      }
      try {
        const user = await verifyFirebaseIdToken(parsed.idToken);
        if (closing) return;
        if (!user || !user.emailVerified) {
          safeWsSend(clientWs, { type: 'error', error: 'Invalid or expired session.' });
          try {
            clientWs.close(1008, 'Unauthorized');
          } catch {
            // ignore
          }
          return;
        }
        authenticated = true;
        clearTimeout(authTimer);

        const voiceName =
          typeof parsed.voiceName === 'string' && ALLOWED_VOICES.has(parsed.voiceName)
            ? parsed.voiceName
            : 'Zephyr';
        const language = parsed.language === 'th' ? 'th' : 'en';
        const subjectContext =
          typeof parsed.subjectContext === 'string' ? parsed.subjectContext.trim().slice(0, 120) : '';

        const systemInstruction = `You are a calm, encouraging real-time study tutor inside StudySpace. Help the student quiz themselves, brainstorm homework outlines, or talk through concepts concisely. ${
          language === 'th'
            ? 'Speak naturally in Thai unless the student speaks English.'
            : 'Speak naturally in English unless the student speaks Thai.'
        }${subjectContext ? ` Current subject: ${subjectContext}.` : ''}`;

        const liveAi = getLiveAi();
        const connectedSession = await liveAi.live.connect({
          model: 'gemini-4-live',
          config: {
            responseModalities: [Modality.AUDIO],
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            speechConfig: {
              voiceConfig: { prebuiltVoiceConfig: { voiceName } },
            },
            systemInstruction,
          },
          callbacks: {
            onmessage: (message: LiveServerMessage) => {
              if (clientWs.readyState !== 1) return;
              const content = message.serverContent;
              if (content?.inputTranscription?.text) {
                safeWsSend(clientWs, { type: 'inputTranscript', text: content.inputTranscription.text });
              }
              if (content?.outputTranscription?.text) {
                safeWsSend(clientWs, { type: 'outputTranscript', text: content.outputTranscription.text });
              }
              for (const part of content?.modelTurn?.parts ?? []) {
                if (part.inlineData?.data) {
                  safeWsSend(clientWs, { type: 'audio', audio: part.inlineData.data });
                }
              }
              if (content?.interrupted) {
                safeWsSend(clientWs, { type: 'interrupted' });
              }
              if (content?.turnComplete) {
                safeWsSend(clientWs, { type: 'turnComplete' });
              }
            },
            onerror: (err) => {
              if (clientWs.readyState === 1) {
                const msg = err instanceof Error ? err.message : 'Live voice connection error.';
                safeWsSend(clientWs, { type: 'error', error: msg });
              }
            },
            onclose: () => {
              if (!closing && clientWs.readyState === 1) {
                safeWsSend(clientWs, { type: 'closed' });
                try {
                  clientWs.close();
                } catch {
                  // ignore
                }
              }
            },
          },
        });

        if (closing) {
          try {
            connectedSession.close();
          } catch {
            // ignore close errors
          }
          return;
        }
        session = connectedSession;
        safeWsSend(clientWs, { type: 'ready' });
      } catch (err) {
        const mapped = mapGeminiError(err);
        if (clientWs.readyState === 1) {
          safeWsSend(clientWs, { type: 'error', error: mapped.message });
          try {
            clientWs.close(1011, 'Live setup failed');
          } catch {
            // ignore
          }
        }
        cleanup();
      }
      return;
    }

    if (!session) return;
    try {
      if (typeof parsed.audio === 'string' && parsed.audio.length > 0) {
        session.sendRealtimeInput({
          audio: { data: parsed.audio, mimeType: 'audio/pcm;rate=16000' },
        });
      } else if (typeof parsed.text === 'string' && parsed.text.trim().length > 0) {
        session.sendRealtimeInput({
          text: parsed.text.trim().slice(0, 1500),
        });
      }
    } catch {
      cleanup();
    }
  });
});

// ---- Vite Middleware / Static Production Assets ----
let viteServer: { close: () => Promise<void> } | null = null;
let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}, shutting down StudySpace server...`);

  const forceTimer = setTimeout(() => {
    process.exit(0);
  }, 3000);
  forceTimer.unref();

  for (const client of wss.clients) {
    try {
      client.close(1001, 'Server restarting');
    } catch {
      // ignore client close errors
    }
  }
  wss.close();

  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
  if (viteServer) {
    await viteServer.close().catch(() => undefined);
    viteServer = null;
  }
  clearTimeout(forceTimer);
  process.exit(0);
}

process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
process.on('SIGINT', () => {
  void shutdown('SIGINT');
});
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection in StudySpace server:', reason);
});

async function start(): Promise<void> {
  const distDir = path.resolve(process.cwd(), 'dist');
  const hasDist = fs.existsSync(path.join(distDir, 'index.html'));

  if (IS_PROD && hasDist) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        allowedHosts: true,
      },
      appType: 'spa',
    });
    viteServer = vite;
    app.use(vite.middlewares);
  }

  server.on('error', (err: NodeJS.ErrnoException) => {
    console.error(`StudySpace server failed to bind ${HOST}:${PORT}:`, err.message);
    process.exit(1);
  });

  server.listen(PORT, HOST, () => {
    console.log(`StudySpace server listening on http://${HOST}:${PORT}`);
  });
}

start().catch((err) => {
  console.error('Failed to start StudySpace server:', err);
  process.exit(1);
});
