/**
 * MODULE 2: Context Builder
 *
 * Takes raw messages[] from the Extractor Engine and produces:
 *   - A structured ContextPacket (JSON memory format)
 *   - Human-readable prompt strings (full, compressed, summary modes)
 *   - Markdown export
 *
 * The ContextPacket is tool-agnostic and survives round-trips.
 */

// ─── Code block helpers ──────────────────────────────────────────────────────

function collapseCodeBlocks(text) {
  return text.replace(/```(\w+)?\n([\s\S]*?)```/g, (_match, lang, code) => {
    const lines = code.split('\n').filter((l) => l.trim() !== '').length;
    return `[code block: ${lines} lines${lang ? ', ' + lang : ''}]`;
  });
}

function extractCodeBlocks(text) {
  const blocks = [];
  text.replace(/```(\w+)?\n([\s\S]*?)```/g, (_match, lang, code) => {
    blocks.push({ lang: lang || 'plain', code: code.trim() });
  });
  return blocks;
}

// ─── Text utilities ──────────────────────────────────────────────────────────

function firstSentences(text, n) {
  const sentences = text.match(/[^.!?]+[.!?]+|\S+$/g) || [text];
  return sentences.slice(0, n).join(' ').trim();
}

function compressContent(content, { headChars = 500, tailChars = 200 } = {}) {
  let text = collapseCodeBlocks(content).trim();
  if (text.length <= headChars + tailChars + 40) return text;
  const head = text.slice(0, headChars).trim();
  const tail = text.slice(-tailChars).trim();
  const omitted = text.length - head.length - tail.length;
  return `${head}\n[...${omitted} chars omitted...]\n${tail}`;
}

function summarizeTurn(msg) {
  const label = msg.role === 'user' ? 'User' : 'Assistant';
  const clean = collapseCodeBlocks(msg.content).replace(/\s+/g, ' ').trim();
  const gist = firstSentences(clean, 1).slice(0, 180);
  return `- ${label}: ${gist}${gist.length < clean.length ? '…' : ''}`;
}

// ─── ContextPacket builder ───────────────────────────────────────────────────

/**
 * Builds a structured ContextPacket from raw messages.
 *
 * Format:
 * {
 *   version: 2,
 *   schema: "aibridge-context",
 *   meta: { sourceAI, sourceUrl, timestamp, messageCount, totalChars },
 *   context: {
 *     goal: string,          // inferred from first user message
 *     progress: string,      // inferred from last assistant message
 *     decisions: string[],   // heuristic extraction
 *     code: CodeBlock[],     // all code blocks found
 *     openQuestions: string[] // user messages ending in '?'
 *   },
 *   messages: Message[]      // full message array
 * }
 */
export function buildContextPacket(messages, meta = {}) {
  if (!messages?.length) return null;

  const firstUser = messages.find((m) => m.role === 'user');
  const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant');

  // Extract all code blocks from the conversation
  const allCode = messages.flatMap((m) => extractCodeBlocks(m.content));

  // Find open questions: user messages ending with '?'
  const openQuestions = messages
    .filter((m) => m.role === 'user')
    .map((m) => {
      const sentences = m.content.match(/[^.!?]+[?]+/g) || [];
      return sentences.map((s) => s.trim());
    })
    .flat()
    .filter((q) => q.length > 10 && q.length < 300)
    .slice(-5); // keep most recent 5

  // Heuristic: find "decision" lines — sentences with action verbs
  const DECISION_PATTERNS = /\b(will|decided|chose|use|using|switched|added|removed|fixed|set|configured|enabled|disabled)\b/i;
  const decisions = messages
    .filter((m) => m.role === 'assistant')
    .flatMap((m) =>
      (m.content.match(/[^.!?\n]+[.!?]/g) || [])
        .filter((s) => DECISION_PATTERNS.test(s) && s.length < 200)
    )
    .slice(-8);

  return {
    version: 2,
    schema: 'aibridge-context',
    meta: {
      sourceAI: meta.sourceAI || 'Unknown AI',
      sourceUrl: meta.sourceUrl || '',
      timestamp: meta.timestamp || Date.now(),
      messageCount: messages.length,
      totalChars: messages.reduce((a, m) => a + m.content.length, 0),
      extractMethod: meta.extractMethod || 'unknown',
    },
    context: {
      goal: firstUser
        ? firstSentences(firstUser.content, 2).slice(0, 300)
        : '',
      progress: lastAssistant
        ? firstSentences(collapseCodeBlocks(lastAssistant.content), 2).slice(0, 300)
        : '',
      decisions,
      code: allCode.slice(-10), // keep last 10 code blocks
      openQuestions,
    },
    messages,
  };
}

// ─── Prompt builders ─────────────────────────────────────────────────────────

/**
 * Full mode: complete transcript, code blocks collapsed, hard char cap.
 */
export function buildFullPrompt(packet, { maxChars = 14000 } = {}) {
  if (!packet) return '';
  const { messages, meta } = packet;

  const header =
    `[Context transferred from ${meta.sourceAI}]\n` +
    `Continue this conversation from where it left off.\n---\n`;
  const footer = `\n---\n[End of transferred context. Continue below.]`;

  const lines = messages.map((m) => {
    const label = m.role === 'user' ? 'Human' : 'Assistant';
    return `${label}: ${collapseCodeBlocks(m.content).trim()}`;
  });

  let body = lines.join('\n\n');
  if ((header + body + footer).length > maxChars) {
    while (lines.length > 1 && (header + lines.join('\n\n') + footer).length > maxChars) {
      lines.shift();
    }
    body = '[Earlier messages omitted]\n\n' + lines.join('\n\n');
  }
  return header + body + footer;
}

/**
 * Compressed mode: older turns → 1-line bullets, recent turns in full.
 */
export function buildCompressedPrompt(packet, { recentTurns = 6, maxChars = 12000 } = {}) {
  if (!packet) return '';
  const { messages, meta } = packet;

  const header =
    `[Context transferred from ${meta.sourceAI} — compressed]\n` +
    `Summary of earlier conversation, then recent exchanges in full.\n---\n`;
  const footer = `\n---\n[End of transferred context. Continue below.]`;

  const splitAt = Math.max(0, messages.length - recentTurns);
  const older = messages.slice(0, splitAt);
  const recent = messages.slice(splitAt);

  const summaryBlock = older.length
    ? `Summary of earlier conversation:\n` + older.map(summarizeTurn).join('\n')
    : '';

  const recentLines = recent.map((m) => {
    const label = m.role === 'user' ? 'Human' : 'Assistant';
    return `${label}: ${compressContent(m.content)}`;
  });

  const recentBlock = recentLines.length
    ? `Recent exchanges:\n` + recentLines.join('\n\n')
    : '';

  let body = [summaryBlock, recentBlock].filter(Boolean).join('\n\n---\n\n');

  if ((header + body + footer).length > maxChars) {
    while (
      recentLines.length > 1 &&
      (header + [summaryBlock, recentLines.join('\n\n')].filter(Boolean).join('\n\n---\n\n') + footer).length > maxChars
    ) {
      recentLines.shift();
    }
    body = [summaryBlock, recentLines.length ? `Recent exchanges:\n` + recentLines.join('\n\n') : '']
      .filter(Boolean).join('\n\n---\n\n');
  }
  return header + body + footer;
}

/**
 * Structured mode: uses the ContextPacket's extracted context fields.
 * Best for "continue a project" use cases.
 */
export function buildStructuredPrompt(packet, aiSummary = null) {
  if (!packet) return '';
  const { context, meta } = packet;

  if (aiSummary) {
    return (
      `[Context transferred from ${meta.sourceAI} — AI-summarized]\n` +
      `${aiSummary}\n` +
      `---\n[End of transferred context. Continue below.]`
    );
  }

  const parts = [
    `[Context transferred from ${meta.sourceAI}]`,
    meta.sourceAI ? `Source: ${meta.sourceAI} · ${meta.messageCount} messages` : '',
  ];

  if (context.goal) parts.push(`## Goal\n${context.goal}`);
  if (context.progress) parts.push(`## Current progress\n${context.progress}`);
  if (context.decisions.length) {
    parts.push(`## Key decisions made\n${context.decisions.map((d) => `- ${d}`).join('\n')}`);
  }
  if (context.code.length) {
    parts.push(
      `## Code written (${context.code.length} blocks)\n` +
        context.code
          .slice(-3)
          .map((b) => `\`\`\`${b.lang}\n${b.code.slice(0, 300)}${b.code.length > 300 ? '\n[...]' : ''}\n\`\`\``)
          .join('\n')
    );
  }
  if (context.openQuestions.length) {
    parts.push(`## Open questions\n${context.openQuestions.map((q) => `- ${q}`).join('\n')}`);
  }

  parts.push(`---\n[End of transferred context. Continue below.]`);
  return parts.filter(Boolean).join('\n\n');
}

/**
 * Markdown export: full readable transcript.
 */
export function buildMarkdownExport(packet) {
  if (!packet) return '';
  const { messages, meta, context } = packet;

  const date = new Date(meta.timestamp).toLocaleString();
  const lines = [
    `# AIBridge Export — ${meta.sourceAI}`,
    `*Exported: ${date} · ${meta.messageCount} messages*`,
    '',
    `## Context Summary`,
    context.goal ? `**Goal:** ${context.goal}` : '',
    context.progress ? `**Last progress:** ${context.progress}` : '',
    '',
    `## Conversation`,
    '',
  ];

  messages.forEach((m, i) => {
    const label = m.role === 'user' ? '**Human**' : '**Assistant**';
    lines.push(`### ${i + 1}. ${label}`);
    lines.push(m.content.trim());
    lines.push('');
  });

  return lines.filter((l) => l !== undefined).join('\n');
}

/**
 * JSON export: full ContextPacket minus the raw messages (compact).
 */
export function buildJsonExport(packet) {
  if (!packet) return '{}';
  // Omit full messages from JSON export to keep it compact
  const { messages: _m, ...rest } = packet;
  return JSON.stringify({ ...rest, messageCount: packet.messages.length }, null, 2);
}

// ─── Stats helper ─────────────────────────────────────────────────────────────

export function getPacketStats(packet) {
  if (!packet) return null;
  const { messages, meta, context } = packet;
  return {
    messageCount: messages.length,
    userCount: messages.filter((m) => m.role === 'user').length,
    assistantCount: messages.filter((m) => m.role === 'assistant').length,
    totalChars: meta.totalChars,
    totalKb: (meta.totalChars / 1024).toFixed(1),
    codeBlocks: context.code.length,
    openQuestions: context.openQuestions.length,
    sourceAI: meta.sourceAI,
  };
}
