import { CHAPTERS, TOPICS, ORDERED_TOPIC_IDS } from '../../data/book/chapters-data.js';
import { OFFICIAL_SEB_50 } from '../../data/code-50/index.js';

const TOPIC_ORDER = {};
ORDERED_TOPIC_IDS.forEach((id, idx) => {
  TOPIC_ORDER[id] = idx;
});

// Each CR-01..40 is REQUIRED only at its DEEPEST prerequisite topic (highest order in ORDERED_TOPIC_IDS).
// Earlier prerequisite topics display it as a forward-looking "example preview" without blocking completion.
export const TOPIC_REQUIRED_SEB_QUESTIONS = {};
export const TOPIC_PREVIEW_SEB_QUESTIONS = {};
export const CR_UNLOCK_TOPIC = {};

for (const q of OFFICIAL_SEB_50) {
  const rts = (q.relatedTopics || []).map((rt) => rt.id).filter((id) => id in TOPIC_ORDER);
  if (!rts.length) continue;
  const sorted = [...new Set(rts)].sort((a, b) => TOPIC_ORDER[a] - TOPIC_ORDER[b]);
  const unlockTopicId = sorted[sorted.length - 1];
  const unlockTopic = TOPICS[unlockTopicId];
  CR_UNLOCK_TOPIC[q.id] = {
    id: unlockTopicId,
    code: unlockTopic?.code || unlockTopicId.replace('-', '.'),
    title: unlockTopic?.title || '',
  };

  const entry = {
    id: q.id,
    num: q.num,
    title: q.title,
    difficulty: q.difficulty,
    part: q.part,
    unlockTopicId,
    unlockTopicCode: unlockTopic?.code || unlockTopicId.replace('-', '.'),
  };

  if (!TOPIC_REQUIRED_SEB_QUESTIONS[unlockTopicId]) TOPIC_REQUIRED_SEB_QUESTIONS[unlockTopicId] = [];
  TOPIC_REQUIRED_SEB_QUESTIONS[unlockTopicId].push(entry);

  for (const earlierId of sorted.slice(0, -1)) {
    if (!TOPIC_PREVIEW_SEB_QUESTIONS[earlierId]) TOPIC_PREVIEW_SEB_QUESTIONS[earlierId] = [];
    TOPIC_PREVIEW_SEB_QUESTIONS[earlierId].push(entry);
  }
}

export function getTopicMcqs(mcqBank, topicId) {
  return mcqBank.filter((m) => m.topicId === topicId);
}

export function getTopicPreviewMcqs(mcqBank, topicId) {
  return mcqBank
    .filter((m) => Array.isArray(m.relatedTopics) && m.relatedTopics.includes(topicId) && m.topicId !== topicId)
    .map((m) => ({
      ...m,
      unlockTopicCode: TOPICS[m.topicId]?.code || String(m.topicId || '').replace('-', '.'),
    }));
}

export function getTopicCodes(topicId) {
  return TOPIC_REQUIRED_SEB_QUESTIONS[topicId] || [];
}

export function getTopicPreviewCodes(topicId) {
  return TOPIC_PREVIEW_SEB_QUESTIONS[topicId] || [];
}

/**
 * Compute completion status for a single book topic:
 * - theoryDone: user has read/marked the lesson page
 * - mcqOk: all MCQs whose deepest topic is topicId are in mcqMasteredIds
 * - codeOk: all CR-01..40 whose deepest topic is topicId are in solvedCodeIds
 * - completed: theoryDone && mcqOk && codeOk
 */
export function getTopicProgress(state, topicId, mcqBank) {
  const theoryDone = state.readTopics.has(topicId) || state.bookmarked.has(topicId);
  const mcqs = getTopicMcqs(mcqBank, topicId);
  const mcqDone = mcqs.filter((m) => state.mcqMasteredIds.has(m.id)).length;
  const mcqOk = mcqs.length === 0 || mcqDone === mcqs.length;

  const codes = getTopicCodes(topicId);
  const codeDone = codes.filter((c) => state.solvedCodeIds.has(c.id)).length;
  const codeOk = codes.length === 0 || codeDone === codes.length;

  const completed = theoryDone && mcqOk && codeOk;
  return {
    topicId,
    theoryDone,
    mcqTotal: mcqs.length,
    mcqDone,
    mcqOk,
    codeTotal: codes.length,
    codeDone,
    codeOk,
    completed,
  };
}

/**
 * Compute completion status for an entire chapter:
 * - All topics in chapter have theoryDone
 * - All MCQs belonging to topics in this chapter are mastered
 * - All CRs whose deepest topic is in this chapter are solved
 */
export function getChapterProgress(state, chapter, mcqBank) {
  const chId = String(chapter.id);
  const topics = chapter.topics || [];
  const topicIds = new Set(topics.map((t) => t.id));
  const topicProgs = topics.map((t) => getTopicProgress(state, t.id, mcqBank));
  const theoryCount = topicProgs.filter((p) => p.theoryDone).length;
  const topicsCompleted = topicProgs.filter((p) => p.completed).length;

  const chMcqs = mcqBank.filter((m) => topicIds.has(m.topicId));
  const chMcqDone = chMcqs.filter((m) => state.mcqMasteredIds.has(m.id)).length;
  const mcqOk = chMcqs.length === 0 || chMcqDone === chMcqs.length;

  const chCodes = topics.flatMap((t) => getTopicCodes(t.id));
  const chCodeDone = chCodes.filter((c) => state.solvedCodeIds.has(c.id)).length;
  const codeOk = chCodes.length === 0 || chCodeDone === chCodes.length;

  const allTheoryDone = topics.length > 0 && theoryCount === topics.length;
  const completed = allTheoryDone && mcqOk && codeOk;

  return {
    chapterId: chId,
    topicsTotal: topics.length,
    theoryCount,
    topicsCompleted,
    mcqTotal: chMcqs.length,
    mcqDone: chMcqDone,
    mcqOk,
    codeTotal: chCodes.length,
    codeDone: chCodeDone,
    codeOk,
    completed,
  };
}

export function getPartProgress(state, partId) {
  const list = partId === 'all' ? OFFICIAL_SEB_50 : OFFICIAL_SEB_50.filter((q) => q.part === partId);
  const done = list.filter((q) => state.solvedCodeIds.has(q.id)).length;
  return {
    total: list.length,
    done,
    completed: list.length > 0 && done === list.length,
  };
}

export function syncAutoCompletion(state, mcqBank) {
  const newlyCompletedTopics = [];
  for (const tId of Object.keys(TOPICS)) {
    const prog = getTopicProgress(state, tId, mcqBank);
    if (prog.completed && !state.autoCompletedTopics.has(tId)) {
      state.autoCompletedTopics.add(tId);
      state.bookmarked.add(tId);
      newlyCompletedTopics.push(`${TOPICS[tId].code}. ${TOPICS[tId].title}`);
    } else if (!prog.completed && state.autoCompletedTopics.has(tId)) {
      state.autoCompletedTopics.delete(tId);
    }
  }

  const newlyCompletedChapters = [];
  for (const ch of CHAPTERS) {
    const prog = getChapterProgress(state, ch, mcqBank);
    const cid = String(ch.id);
    if (prog.completed && !state.autoCompletedChapters.has(cid)) {
      state.autoCompletedChapters.add(cid);
      newlyCompletedChapters.push(`Chương ${ch.id}: ${ch.title}`);
    } else if (!prog.completed && state.autoCompletedChapters.has(cid)) {
      state.autoCompletedChapters.delete(cid);
    }
  }

  if (newlyCompletedChapters.length > 0) {
    state.completionToast = `🎉 Hoàn thành ${newlyCompletedChapters[0]}!`;
  } else if (newlyCompletedTopics.length > 0) {
    state.completionToast = `✓ Tự động đánh dấu hoàn thành: ${newlyCompletedTopics[0]}`;
  }
}
