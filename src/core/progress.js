import { CHAPTERS, TOPICS } from '../../data/book/chapters-data.js';
import { OFFICIAL_SEB_50, TOPIC_TO_SEB_QUESTIONS } from '../../data/code-50/index.js';

// Map each book chapter to its primary coding problem part (CR-01..CR-40)
export const CHAPTER_TO_CODE_PART = {
  '1': null,
  '2': 'File',
  '3': 'Process',
  '4': 'Thread',
  '5': 'Song song',
  '6': 'Song song',
  '7': 'Quy hoạch động',
};

export function getTopicMcqs(mcqBank, topicId) {
  return mcqBank.filter((m) => m.topicId === topicId);
}

export function getTopicCodes(topicId) {
  return TOPIC_TO_SEB_QUESTIONS[topicId] || [];
}

/**
 * Compute completion status for a single book topic:
 * - theoryDone: user has read/marked the lesson page
 * - mcqOk: all MCQs mapped to this topic are in mcqMasteredIds (or 0 MCQs exist)
 * - codeOk: all CR-01..40 mapped to this topic are in solvedCodeIds (or 0 CRs exist)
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
 * - All MCQs in chapter are mastered
 * - All coding problems for chapter's part (if any) are solved
 */
export function getChapterProgress(state, chapter, mcqBank) {
  const chId = String(chapter.id);
  const topics = chapter.topics || [];
  const topicProgs = topics.map((t) => getTopicProgress(state, t.id, mcqBank));
  const theoryCount = topicProgs.filter((p) => p.theoryDone).length;
  const topicsCompleted = topicProgs.filter((p) => p.completed).length;

  const chMcqs = mcqBank.filter((m) => String(m.chapter) === chId);
  const chMcqDone = chMcqs.filter((m) => state.mcqMasteredIds.has(m.id)).length;
  const mcqOk = chMcqs.length === 0 || chMcqDone === chMcqs.length;

  const part = CHAPTER_TO_CODE_PART[chId];
  const chCodes = part ? OFFICIAL_SEB_50.filter((q) => q.part === part) : [];
  const chCodeDone = chCodes.filter((q) => state.solvedCodeIds.has(q.id)).length;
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

/**
 * Automatically sync state.bookmarked with auto-completed topics so legacy counters
 * stay accurate, and return any newly completed topic/chapter titles for toast notice.
 */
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
