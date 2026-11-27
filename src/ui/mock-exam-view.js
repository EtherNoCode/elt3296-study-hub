import { esc, formatInlineCode, highlightCodeSnippet, shuffleArray, scrollTopInstant } from '../core/dom.js';
import { renderLatexInElement } from '../core/latex.js';
import { attachIdeEditor } from '../core/code-editor-ide.js?v=9';
import { OFFICIAL_SEB_50, gradeSubmission } from '../../data/code-50/index.js?v=11';
import { REAL_TEST_CASES } from '../../data/code-50/test-cases.js?v=11';
import { runRealTestSuite } from '../core/c-runner.js?v=11';
import { syncAutoCompletion } from '../core/progress.js?v=12';

const CH_NAMES = {
  1: 'Ch.1 Linux & Shell',
  2: 'Ch.2 File I/O',
  3: 'Ch.3 Process & Pipe',
  4: 'Ch.4 Thread & Sync',
  5: 'Ch.5 Song song',
  6: 'Ch.6 Cache & QSort',
  7: 'Ch.7 Quy hoạch động',
};

let mockTimerId = null;

export function stopMockExamTimer() {
  if (mockTimerId) {
    clearInterval(mockTimerId);
    mockTimerId = null;
  }
}

function shuffleMcqOptions(q) {
  const tagged = q.options.map((text, idx) => ({ text, ok: idx === q.answer }));
  const mixed = shuffleArray(tagged);
  return {
    ...q,
    options: mixed.map((m) => m.text),
    answer: mixed.findIndex((m) => m.ok),
  };
}

function pick20Mcqs(bank, distMode) {
  if (!bank.length) return [];
  if (distMode === 'uniform') {
    return shuffleArray(bank).slice(0, 20).map(shuffleMcqOptions);
  }
  const quotas = { 1: 7, 2: 3, 3: 3, 4: 3, 5: 2, 6: 1, 7: 1 };
  const picked = [];
  for (const [ch, need] of Object.entries(quotas)) {
    const pool = shuffleArray(bank.filter((q) => String(q.chapter) === ch));
    picked.push(...pool.slice(0, need));
  }
  return shuffleArray(picked).map(shuffleMcqOptions);
}

function pick3CodeQuestions() {
  const easyPool = shuffleArray(OFFICIAL_SEB_50.filter((q) => q.difficulty === 'Dễ'));
  const medPool = shuffleArray(OFFICIAL_SEB_50.filter((q) => q.difficulty === 'Trung bình'));
  const hardPool = shuffleArray(OFFICIAL_SEB_50.filter((q) => q.difficulty === 'Khó'));

  const q1 = easyPool[0];
  const q2 = medPool.find((q) => q.part !== q1?.part) || medPool[0];
  const q3 = hardPool.find((q) => q.part !== q1?.part && q.part !== q2?.part)
    || hardPool.find((q) => q.part !== q2?.part)
    || hardPool[0];

  return [q1, q2, q3].filter(Boolean).map((q) => q.id);
}

function createNewMockExam(bank, distMode = 'realistic', durationMin = 90) {
  const codeIds = pick3CodeQuestions();
  const codeDrafts = {};
  for (const id of codeIds) codeDrafts[id] = '';
  return {
    distMode,
    durationMin,
    secondsLeft: durationMin * 60,
    activeSection: 'mcq', // 'mcq' | 'code-0' | 'code-1' | 'code-2'
    mcqQuestions: pick20Mcqs(bank, distMode),
    mcqPicks: {},
    mcqFlags: [],
    codeIds,
    codeDrafts,
    codeStatic: {},
    codeReal: {},
    codeShowSolution: {},
    codeShowExplain: {},
    submitted: false,
    startedAt: Date.now(),
  };
}

function formatClock(sec) {
  const s = Math.max(0, sec);
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

function ensureTimer(state, mcqBank, persist, rerender) {
  stopMockExamTimer();
  const exam = state.mockExam;
  if (!exam || exam.submitted || state.activeTab !== 'mock') return;
  mockTimerId = setInterval(() => {
    if (state.activeTab !== 'mock' || !state.mockExam || state.mockExam.submitted) {
      stopMockExamTimer();
      return;
    }
    state.mockExam.secondsLeft--;
    const el = document.getElementById('mockExamClock');
    if (el) el.textContent = formatClock(state.mockExam.secondsLeft);
    if (state.mockExam.secondsLeft % 10 === 0) persist();
    if (state.mockExam.secondsLeft <= 0) {
      finalizeMockExam(state, mcqBank, persist);
      rerender();
    }
  }, 1000);
}

function finalizeMockExam(state, mcqBank, persist) {
  stopMockExamTimer();
  const exam = state.mockExam;
  if (!exam || exam.submitted) return;
  exam.submitted = true;

  // Grade MCQs & sync mastery
  exam.mcqQuestions.forEach((q, idx) => {
    if (exam.mcqPicks[idx] === q.answer) {
      state.mcqMasteredIds.add(q.id);
      state.wrongMcqIds.delete(q.id);
    } else {
      state.wrongMcqIds.add(q.id);
    }
  });

  // Run static precheck on any code drafts that haven't been graded yet
  for (const crId of exam.codeIds) {
    const q = OFFICIAL_SEB_50.find((x) => x.id === crId);
    if (!q) continue;
    const code = exam.codeDrafts[crId] || '';
    if (!exam.codeStatic[crId]) {
      exam.codeStatic[crId] = gradeSubmission(q, code);
    }
    const rr = exam.codeReal[crId];
    if (rr && !rr.compileError && rr.total > 0 && rr.passed === rr.total) {
      state.solvedCodeIds.add(crId);
    }
  }

  syncAutoCompletion(state, mcqBank);
  persist();
}

function computeExamScores(exam) {
  let mcqCorrect = 0;
  exam.mcqQuestions.forEach((q, idx) => {
    if (exam.mcqPicks[idx] === q.answer) mcqCorrect++;
  });
  const mcqTotal = exam.mcqQuestions.length || 20;
  const mcqScore4 = (mcqCorrect / mcqTotal) * 4.0;

  const codeBreakdown = exam.codeIds.map((id, i) => {
    const rr = exam.codeReal[id];
    const st = exam.codeStatic[id];
    const draft = (exam.codeDrafts[id] || '').trim();
    let score10 = 0;
    let sourceLabel = 'Chưa làm';
    if (rr && !rr.compileError && !rr.networkError && rr.total > 0) {
      const ratio = rr.passed / rr.total;
      const penalty = st?.criteria?.[1]?.score === 0 ? 0.35 : 1.0;
      score10 = Number((10 * ratio * penalty).toFixed(1));
      sourceLabel = `GCC ${rr.passed}/${rr.total} test`;
    } else if (rr?.compileError) {
      score10 = 0;
      sourceLabel = 'Lỗi biên dịch';
    } else if (draft && st) {
      score10 = Number((st.score10 * 0.6).toFixed(1));
      sourceLabel = `Kiểm tra tĩnh (chưa chạy GCC)`;
    }
    return { id, idx: i, score10, sourceLabel };
  });

  // Weight 3 coding questions (e.g. 2.0 + 2.0 + 2.0 = 6.0 pts out of 10)
  const codeScore6 = codeBreakdown.reduce((acc, c) => acc + (c.score10 / 10) * 2.0, 0);
  const total10 = mcqScore4 + codeScore6;

  return {
    mcqCorrect,
    mcqTotal,
    mcqScore4,
    codeBreakdown,
    codeScore6,
    total10,
  };
}

function renderMcqPart(exam) {
  const letters = ['A', 'B', 'C', 'D'];
  const flags = new Set(exam.mcqFlags || []);
  const answered = Object.keys(exam.mcqPicks).length;

  return `
    <div class="mcq-exam-grid">
      <div class="mcq-list">
        ${exam.mcqQuestions
          .map((q, idx) => {
            const picked = exam.mcqPicks[idx];
            const reveal = exam.submitted;
            const flagged = flags.has(idx);
            return `
              <article class="mcq-card" id="mockMcqCard-${idx}">
                <div class="mcq-card-head">
                  <div class="mcq-badges">
                    <span style="font-weight:700;color:var(--fg)">Câu ${idx + 1} / ${exam.mcqQuestions.length}</span>
                    <span class="pill-tag ch">${esc(CH_NAMES[q.chapter] || `Ch.${q.chapter}`)}</span>
                    ${q.tag === 'real-exam' ? `<span class="pill-tag real">★ Đề thi thật UET</span>` : ''}
                  </div>
                  <button type="button" class="flag-btn ${flagged ? 'flagged' : ''}" data-mock-flag="${idx}">
                    ${flagged ? '🚩 Đã đặt cờ' : '⚑ Đặt cờ'}
                  </button>
                </div>

                <div class="mcq-question-text">${formatInlineCode(q.question)}</div>
                ${q.code ? `<pre class="mcq-code-block"><code>${highlightCodeSnippet(q.code)}</code></pre>` : ''}

                <div class="mcq-opts">
                  ${q.options
                    .map((opt, oi) => {
                      let cls = '';
                      if (reveal) {
                        if (oi === q.answer) cls = 'correct';
                        else if (picked === oi) cls = 'wrong';
                      } else if (picked === oi) {
                        cls = 'selected';
                      }
                      return `
                        <button type="button" class="mcq-opt ${cls}" data-mock-mcq-idx="${idx}" data-mock-mcq-opt="${oi}">
                          <span class="mcq-letter">${letters[oi]}.</span>
                          <span>${formatInlineCode(opt)}</span>
                        </button>`;
                    })
                    .join('')}
                </div>

                ${
                  reveal
                    ? `<div class="mcq-explain">
                        <b>Giải thích (${letters[q.answer]} đúng):</b> ${formatInlineCode(q.explain)}
                      </div>`
                    : ''
                }
              </article>
            `;
          })
          .join('')}
      </div>

      <aside class="exam-panel">
        <div style="font-size:12px;font-weight:700;text-transform:uppercase;color:var(--mut);letter-spacing:0.05em">
          Phần I · Trắc nghiệm (20 câu)
        </div>
        <div style="font-size:12.5px;color:var(--mut);margin:6px 0 10px">
          Đã chọn: <b>${answered}/${exam.mcqQuestions.length}</b> · Đặt cờ: <b>${flags.size}</b>
        </div>
        <div class="exam-nav-grid">
          ${exam.mcqQuestions
            .map((q, idx) => {
              const picked = exam.mcqPicks[idx];
              const hasPick = typeof picked === 'number';
              let cls = '';
              if (exam.submitted) cls = picked === q.answer ? 'is-ok' : 'is-err';
              else if (hasPick) cls = 'answered';
              if (flags.has(idx)) cls += ' flagged';
              return `<button type="button" class="exam-nav-cell ${cls}" data-mock-scroll-mcq="${idx}">${idx + 1}</button>`;
            })
            .join('')}
        </div>
        <div style="display:grid;gap:8px">
          <button type="button" class="btn sm" data-mock-sec="code-0">Sang Phần II: Câu 1 (Dễ) →</button>
        </div>
      </aside>
    </div>
  `;
}

function renderMockCodeResult(state, exam, q) {
  const isRunning = state.mockRunningId === q.id;
  const rr = exam.codeReal[q.id];
  const rep = exam.codeStatic[q.id];
  const tcList = REAL_TEST_CASES[q.id] || [];
  const hiddenCnt = tcList.filter((t) => t.hidden).length;

  if (isRunning) {
    return `
      <section class="grade-box grade-panel-bottom" id="mockGradeBox">
        <div style="font-size:13.8px;font-weight:700;color:#fbbf24">⏳ ${esc(state.mockRunStatus || 'Đang biên dịch GCC Linux & chạy test ẩn…')}</div>
      </section>
    `;
  }
  if (!rr && !rep) {
    return `
      <section class="grade-box grade-panel-bottom is-collapsed" id="mockGradeBox">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
          <strong style="font-size:13px;color:#f8fafc">🖥 Sandbox GCC (${tcList.length} Test · ${hiddenCnt} Ẩn)</strong>
          <span style="font-size:12px;color:#94a3b8">Bấm <b>▶ Biên dịch &amp; Chấm Test</b> hoặc <code>Ctrl+Enter</code> để kiểm tra bài code này.</span>
        </div>
      </section>
    `;
  }

  let realHtml = '';
  if (rr) {
    if (rr.networkError) {
      realHtml = `<div class="tc-run-row is-fail"><div style="color:#f06a6a;font-weight:700">⚠ Lỗi kết nối GCC (${esc(rr.networkError)})</div></div>`;
    } else if (rr.compileError) {
      realHtml = `<div class="tc-run-row is-fail"><div style="color:#f06a6a;font-weight:700">🔴 Lỗi Biên Dịch GCC</div><pre class="gcc-err-pre">${esc(rr.compileError)}</pre></div>`;
    } else {
      const allPass = rr.passed === rr.total && rr.total > 0;
      realHtml = `
        <div style="margin-bottom:10px">
          <div style="font-size:14.5px;font-weight:700;color:${allPass ? '#4cc38a' : '#f0ab4c'};margin-bottom:8px">
            ${allPass ? `✅ PASS ${rr.passed}/${rr.total} Test Case!` : `⚠ Đạt ${rr.passed}/${rr.total} Test Case`}
          </div>
          <div class="tc-run-list">
            ${rr.results
              .map(
                (r) => `
              <div class="tc-run-row ${r.ok ? 'is-pass' : 'is-fail'}">
                <div style="display:flex;justify-content:space-between;font-size:12.6px;font-weight:650">
                  <span style="color:#f1f5f9">${r.ok ? '✅' : '❌'} ${esc(r.name)}</span>
                  <span style="font-family:var(--font-mono);color:${r.ok ? '#4cc38a' : '#f06a6a'}">${esc(r.status)}</span>
                </div>
                ${r.setupSummary ? `<div style="font-size:11.6px;color:#93c5fd;margin-top:5px">📂 ${esc(r.setupSummary)}</div>` : ''}
                <div class="tc-io-grid">
                  <div><div style="font-size:11px;color:#94a3b8">Đầu vào (stdin)</div><div class="tc-diff-box">${esc(r.stdin || '(rỗng)')}</div></div>
                  <div><div style="font-size:11px;color:#94a3b8">Kỳ vọng</div><div class="tc-diff-box">${esc(r.expected || '(rỗng)')}</div></div>
                  <div><div style="font-size:11px;color:#94a3b8">Thực tế</div><div class="tc-diff-box">${esc(r.actual || '(không in gì)')}</div></div>
                </div>
              </div>`
              )
              .join('')}
          </div>
        </div>
      `;
    }
  }

  const staticHtml = rep
    ? `<div style="font-size:12.5px;color:#cbd5e1">Kiểm tra tĩnh: <b style="color:${rep.score10 >= 9 ? '#4cc38a' : '#f0ab4c'}">${rep.score10.toFixed(1)}/10.0</b> — ${esc(rep.badge)}</div>`
    : '';

  return `<section class="grade-box grade-panel-bottom" id="mockGradeBox">${realHtml}${staticHtml}</section>`;
}

function renderCodePart(state, exam, codeIdx) {
  const crId = exam.codeIds[codeIdx];
  const q = OFFICIAL_SEB_50.find((x) => x.id === crId);
  if (!q) return '<div class="mcq-card">Không tìm thấy câu code.</div>';

  const spec = q.graderSpec || {};
  const draft = exam.codeDrafts[crId] ?? '';
  const showSol = exam.submitted && exam.codeShowSolution[crId];
  const showExp = exam.submitted && exam.codeShowExplain[crId];
  const solLines = String(q.solution || '').trimEnd().split('\n');
  const levelLabel = codeIdx === 0 ? 'Câu 1 · Mức Dễ' : codeIdx === 1 ? 'Câu 2 · Mức Trung bình' : 'Câu 3 · Mức Khó';
  const diffCls = q.difficulty === 'Dễ' ? 'easy' : q.difficulty === 'Khó' ? 'hard' : 'medium';

  return `
    <div class="studio-deck" id="mockStudioDeck">
      <div class="studio-split">
        <section class="pane-problem" id="mockPaneLeft">
          <div class="sheet-running-head" style="margin-bottom:10px">
            <span>${esc(levelLabel)} · ${esc(q.partLabel)}</span>
            <div style="display:flex;gap:6px">
              ${codeIdx > 0 ? `<button type="button" class="btn sm" data-mock-sec="code-${codeIdx - 1}">‹ Câu ${codeIdx}</button>` : `<button type="button" class="btn sm" data-mock-sec="mcq">‹ Phần I (TN)</button>`}
              ${codeIdx < 2 ? `<button type="button" class="btn sm primary" data-mock-sec="code-${codeIdx + 1}">Câu ${codeIdx + 2} ›</button>` : ''}
            </div>
          </div>

          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px">
            <span class="mono" style="font-size:12.8px;font-weight:700;padding:3px 10px;border-radius:7px;background:var(--fg);color:var(--surface)">${esc(q.id)}</span>
            <span class="diff-pill ${diffCls}">${esc(q.difficulty)}</span>
            ${
              exam.submitted
                ? `<button type="button" class="left-explain-toggle ${showExp ? 'is-open' : ''}" id="btnMockToggleExplain">
                    ${showExp ? '📄 Xem lại Đề bài' : '📘 Xem Giải thích (Ý tưởng & Code)'}
                   </button>`
                : `<span style="font-family:var(--font-ui);font-size:12px;color:var(--mut)">🔒 Đáp án &amp; giải thích mở khóa sau khi Nộp bài</span>`
            }
          </div>

          <h2 style="margin:0 0 10px;font-size:21px;line-height:1.3">${esc(q.title)}</h2>

          ${
            showExp && q.detailGuide
              ? `<div class="academic-guide">
                  <section class="guide-section">
                    <h3 class="guide-block-title"><span class="guide-num">1</span> Ý tưởng &amp; Bản chất</h3>
                    <p class="guide-prose">${formatInlineCode(q.detailGuide.idea?.summary || q.detailGuide.origin || '')}</p>
                    ${
                      q.detailGuide.idea?.steps?.length
                        ? `<ol class="idea-step-list">${q.detailGuide.idea.steps.map((s) => `<li>${formatInlineCode(s)}</li>`).join('')}</ol>`
                        : ''
                    }
                  </section>
                  <section class="guide-section">
                    <h3 class="guide-block-title"><span class="guide-num">2</span> Khung sườn nhớ nhanh</h3>
                    <ol class="recipe-list">${(q.detailGuide.examRecipe || []).map((s) => `<li>${formatInlineCode(s)}</li>`).join('')}</ol>
                  </section>
                </div>`
              : `<div class="static-rule-box">
                  <div><b>Kiểm tra tĩnh:</b> ${esc(q.staticSummary)}</div>
                  ${spec.requiredApis?.length ? `<div style="margin-top:4px"><b>API bắt buộc:</b> ${spec.requiredApis.map((a) => `<code>${esc(a)}</code>`).join(' ')}</div>` : ''}
                  ${spec.forbiddenApis?.length ? `<div style="margin-top:4px;color:var(--ink-err)"><b>Hàm bị cấm:</b> ${spec.forbiddenApis.map((a) => `<code>${esc(a)}</code>`).join(' ')}</div>` : ''}
                </div>
                <h3 style="font-size:16px;margin:14px 0 6px">Đề bài</h3>
                <p style="margin:0 0 12px;font-size:15.2px;line-height:1.65">${esc(q.prompt)}</p>
                <h3 style="font-size:16px;margin:10px 0 6px">Yêu cầu bắt buộc</h3>
                <ul style="margin:0 0 12px;padding-left:20px;font-size:14.6px;line-height:1.6">
                  ${(q.requirements || []).map((r) => `<li>${esc(r)}</li>`).join('')}
                </ul>
                <div style="padding:11px 13px;border-radius:10px;background:var(--surface-sub);border:1px solid var(--bd);font-size:14.2px;display:grid;gap:4px">
                  <div><b>Input:</b> ${esc(q.inputSpec)}</div>
                  <div><b>Output:</b> ${esc(q.outputSpec)}</div>
                </div>
                ${
                  q.example
                    ? `<div style="margin-top:12px">
                        <div class="io-grid">
                          <div class="io-box"><div class="io-label">stdin</div><pre class="io-pre">${esc(q.example.input || '(rỗng)')}</pre></div>
                          <div class="io-box"><div class="io-label">stdout</div><pre class="io-pre">${esc(q.example.output || '')}</pre></div>
                        </div>
                      </div>`
                    : ''
                }`
          }
        </section>

        <div class="pane-code">
          <div class="code-window">
            <div class="code-win-bar">
              <div class="win-tabs">
                <button type="button" class="win-tab ${!showSol ? 'active' : ''}" data-mock-sol="0">✍ Bài làm của bạn</button>
                ${
                  exam.submitted
                    ? `<button type="button" class="win-tab ${showSol ? 'active' : ''}" data-mock-sol="1">📖 Đáp án chuẩn</button>`
                    : ''
                }
              </div>
              <div class="win-actions">
                ${
                  !showSol
                    ? `<button type="button" class="win-btn" id="btnMockStatic">Kiểm tra tĩnh</button>
                       <button type="button" class="win-btn grade" id="btnMockRunGcc" ${state.mockRunningId === q.id ? 'disabled' : ''}>${state.mockRunningId === q.id ? '⏳ Đang chạy…' : '▶ Biên dịch & Chấm Test'}</button>`
                    : ''
                }
              </div>
            </div>

            <div class="code-scroll-body">
              ${
                !showSol
                  ? `<div class="editor-ide-wrap">
                       <div class="editor-gutter" id="mockEditorGutter" aria-hidden="true"><div class="eg-ln is-active">1</div></div>
                       <textarea class="code-editor-area" id="mockCodeInput" spellcheck="false" autocomplete="off" wrap="off" placeholder="// Tự viết chương trình C11 hoàn chỉnh cho ${esc(q.id)} (${esc(q.difficulty)})&#10;// Bấm Ctrl+Enter để biên dịch GCC thật &amp; chấm test ngay trong phòng thi thử.">${esc(draft)}</textarea>
                     </div>`
                  : `<div class="code-numbered">
                      ${solLines.map((ln, i) => `<div class="code-ln"><span class="code-ln-num">${i + 1}</span><span class="code-ln-src">${highlightCodeSnippet(ln)}</span></div>`).join('')}
                    </div>`
              }
            </div>

            <div class="code-win-foot">
              <span class="mono" id="mockCursorPos" style="color:#cbd5e1">Dòng 1, Cột 1</span>
              <span>${esc(spec.compileFlags || 'gcc -O2 -Wall -Wextra -std=c11 -pthread')}</span>
            </div>
          </div>
        </div>
      </div>
      ${renderMockCodeResult(state, exam, q)}
    </div>
  `;
}

export function renderMockExamView(state, mcqBank) {
  if (!state.mockExam || !state.mockExam.mcqQuestions?.length || !state.mockExam.codeIds?.length) {
    state.mockExam = createNewMockExam(mcqBank, 'realistic', 90);
  }
  const exam = state.mockExam;
  const answeredMcq = Object.keys(exam.mcqPicks).length;
  const codeDoneCnt = exam.codeIds.filter((id) => (exam.codeDrafts[id] || '').trim().length > 0).length;
  const scores = exam.submitted ? computeExamScores(exam) : null;

  const codeTabsHtml = exam.codeIds
    .map((id, idx) => {
      const q = OFFICIAL_SEB_50.find((x) => x.id === id);
      const lvl = idx === 0 ? 'Dễ' : idx === 1 ? 'TB' : 'Khó';
      const rr = exam.codeReal[id];
      const badge = rr && !rr.compileError && rr.total > 0
        ? (rr.passed === rr.total ? '✅' : `${rr.passed}/${rr.total}`)
        : (exam.codeDrafts[id] || '').trim()
          ? '✍'
          : '';
      return `
        <button type="button" class="mcq-mode-btn ${exam.activeSection === `code-${idx}` ? 'active' : ''}" data-mock-sec="code-${idx}">
          💻 Câu ${idx + 1} (${lvl}: ${esc(id)}) ${badge}
        </button>
      `;
    })
    .join('');

  return `
    <div class="mcq-shell" id="mockRootEl">
      <section class="mcq-hero">
        <div class="mcq-hero-top">
          <div>
            <div style="font-family:var(--font-ui);font-size:12px;font-weight:700;color:var(--accent-strong);text-transform:uppercase;letter-spacing:0.05em">
              Phòng Thi Thử Tổng Hợp · Đúng Format Đề Thi Cuối Kỳ ELT 3296
            </div>
            <h1 style="margin:4px 0 6px;font-size:24px;line-height:1.25">
              20 Câu Trắc Nghiệm + 3 Câu Tự Luận Code (Dễ · Trung Bình · Khó)
            </h1>
            <div style="font-family:var(--font-ui);font-size:13.5px;color:var(--mut)">
              Bốc ngẫu nhiên từ <b>${mcqBank.length} câu TN</b> &amp; <b>40 câu Code (CR-01..40)</b> ·
              Đã làm: <b>${answeredMcq}/20 TN</b> · <b>${codeDoneCnt}/3 Code</b>
            </div>
          </div>

          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
            <div class="mock-clock-pill ${exam.secondsLeft <= 300 && !exam.submitted ? 'is-low' : ''}">
              ⏱ <span id="mockExamClock">${formatClock(exam.secondsLeft)}</span>
            </div>
            ${
              !exam.submitted
                ? `<button type="button" class="btn primary" id="btnSubmitFullMock">Nộp bài &amp; Chấm toàn đề</button>`
                : ''
            }
            <button type="button" class="btn accent" id="btnNewFullMock">🎲 Bốc đề mới</button>
          </div>
        </div>

        <div class="mcq-filters" style="justify-content:space-between;align-items:center">
          <div class="mcq-mode-bar">
            <button type="button" class="mcq-mode-btn ${exam.activeSection === 'mcq' ? 'active' : ''}" data-mock-sec="mcq">
              📝 Phần I: 20 Trắc nghiệm (${answeredMcq}/20)
            </button>
            ${codeTabsHtml}
          </div>

          <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
            <button type="button" class="btn sm ${exam.distMode === 'realistic' ? 'active' : ''}" data-mock-dist="realistic" title="7 câu Ch1, 3 câu Ch2, 3 câu Ch3, 3 câu Ch4, 2 câu Ch5, 1 câu Ch6, 1 câu Ch7">
              Phân bố đề UET
            </button>
            <button type="button" class="btn sm ${exam.distMode === 'uniform' ? 'active' : ''}" data-mock-dist="uniform" title="Bốc ngẫu nhiên đều trên cả 170 câu">
              Ngẫu nhiên đều 170 câu
            </button>
          </div>
        </div>
      </section>

      ${
        scores
          ? `<div class="score-summary-banner" style="flex-direction:column;align-items:stretch;gap:10px">
              <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">
                <div>
                  <div style="font-size:16px;font-weight:700">Kết Quả Thi Thử Toàn Đề (20 TN + 3 Code)</div>
                  <div style="font-size:13.8px;margin-top:3px">
                    Trắc nghiệm: <b>${scores.mcqCorrect}/${scores.mcqTotal}</b> (${scores.mcqScore4.toFixed(2)}/4.0đ) ·
                    Code 3 câu: <b>${scores.codeScore6.toFixed(2)}/6.0đ</b> ·
                    <b>Tổng dự kiến: ${scores.total10.toFixed(2)} / 10.0 điểm</b>
                  </div>
                </div>
                <div style="display:flex;gap:8px;flex-wrap:wrap">
                  <button type="button" class="btn sm" id="btnGradeAllMockGcc" ${state.mockRunningId ? 'disabled' : ''}>▶ Chạy GCC cho 3 bài Code</button>
                  <button type="button" class="btn primary sm" id="btnNewFullMockBanner">↻ Bốc đề thi mới</button>
                </div>
              </div>
              <div style="display:flex;gap:10px;flex-wrap:wrap;font-family:var(--font-ui);font-size:13px">
                ${scores.codeBreakdown
                  .map(
                    (c) => `<button type="button" class="btn sm" data-mock-sec="code-${c.idx}">
                      Câu ${c.idx + 1} (${esc(c.id)}): <b>${c.score10.toFixed(1)}/10</b> · ${esc(c.sourceLabel)}
                    </button>`
                  )
                  .join('')}
              </div>
            </div>`
          : ''
      }

      ${
        exam.activeSection === 'mcq'
          ? renderMcqPart(exam)
          : renderCodePart(state, exam, Number(exam.activeSection.split('-')[1] || 0))
      }
    </div>
  `;
}

export function bindMockExamView(state, mcqBank, persist, rerender) {
  const root = document.getElementById('mockRootEl');
  if (root) renderLatexInElement(root);
  ensureTimer(state, mcqBank, persist, rerender);

  const exam = state.mockExam;
  if (!exam) return;

  document.querySelectorAll('[data-mock-sec]').forEach((b) => {
    b.addEventListener('click', () => {
      exam.activeSection = b.dataset.mockSec;
      persist();
      rerender();
      scrollTopInstant();
    });
  });

  const makeNew = (distMode = exam.distMode) => {
    stopMockExamTimer();
    state.mockExam = createNewMockExam(mcqBank, distMode, 90);
    persist();
    rerender();
    scrollTopInstant();
  };

  document.getElementById('btnNewFullMock')?.addEventListener('click', () => makeNew(exam.distMode));
  document.getElementById('btnNewFullMockBanner')?.addEventListener('click', () => makeNew(exam.distMode));

  document.querySelectorAll('[data-mock-dist]').forEach((b) => {
    b.addEventListener('click', () => makeNew(b.dataset.mockDist));
  });

  document.getElementById('btnSubmitFullMock')?.addEventListener('click', () => {
    finalizeMockExam(state, mcqBank, persist);
    rerender();
    scrollTopInstant();
  });

  // MCQ interactions
  document.querySelectorAll('[data-mock-mcq-opt]').forEach((b) => {
    b.addEventListener('click', () => {
      if (exam.submitted) return;
      const idx = Number(b.dataset.mockMcqIdx);
      const opt = Number(b.dataset.mockMcqOpt);
      exam.mcqPicks[idx] = opt;
      persist();
      rerender();
    });
  });

  document.querySelectorAll('[data-mock-flag]').forEach((b) => {
    b.addEventListener('click', () => {
      const idx = Number(b.dataset.mockFlag);
      const set = new Set(exam.mcqFlags || []);
      if (set.has(idx)) set.delete(idx);
      else set.add(idx);
      exam.mcqFlags = [...set];
      persist();
      rerender();
    });
  });

  document.querySelectorAll('[data-mock-scroll-mcq]').forEach((b) => {
    b.addEventListener('click', () => {
      document.getElementById(`mockMcqCard-${b.dataset.mockScrollMcq}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });

  // Code section interactions
  if (exam.activeSection.startsWith('code-')) {
    const codeIdx = Number(exam.activeSection.split('-')[1] || 0);
    const crId = exam.codeIds[codeIdx];
    const q = OFFICIAL_SEB_50.find((x) => x.id === crId);

    const runStatic = () => {
      if (!q) return;
      const ed = document.getElementById('mockCodeInput');
      if (ed) exam.codeDrafts[crId] = ed.value;
      exam.codeStatic[crId] = gradeSubmission(q, exam.codeDrafts[crId] || '');
      persist();
      rerender();
    };

    const runGcc = async (targetId = crId) => {
      const tq = OFFICIAL_SEB_50.find((x) => x.id === targetId);
      if (!tq || state.mockRunningId) return;
      if (targetId === crId) {
        const ed = document.getElementById('mockCodeInput');
        if (ed) exam.codeDrafts[crId] = ed.value;
      }
      const code = exam.codeDrafts[targetId] || '';
      exam.codeStatic[targetId] = gradeSubmission(tq, code);
      if (!code.trim()) {
        delete exam.codeReal[targetId];
        persist();
        rerender();
        return;
      }
      state.mockRunningId = targetId;
      state.mockRunStatus = `Đang biên dịch GCC Linux cho ${targetId}…`;
      rerender();
      try {
        const res = await runRealTestSuite(code, REAL_TEST_CASES[targetId] || []);
        exam.codeReal[targetId] = res;
        if (!res.compileError && res.total > 0 && res.passed === res.total) {
          state.solvedCodeIds.add(targetId);
          syncAutoCompletion(state, mcqBank);
        }
      } catch (err) {
        exam.codeReal[targetId] = { networkError: err?.message || 'Timeout' };
      } finally {
        state.mockRunningId = null;
        state.mockRunStatus = '';
        persist();
        rerender();
      }
    };

    document.getElementById('btnMockStatic')?.addEventListener('click', runStatic);
    document.getElementById('btnMockRunGcc')?.addEventListener('click', () => runGcc(crId));

    document.querySelectorAll('[data-mock-sol]').forEach((b) => {
      b.addEventListener('click', () => {
        exam.codeShowSolution[crId] = b.dataset.mockSol === '1';
        persist();
        rerender();
      });
    });

    document.getElementById('btnMockToggleExplain')?.addEventListener('click', () => {
      exam.codeShowExplain[crId] = !exam.codeShowExplain[crId];
      persist();
      rerender();
    });

    const ed = document.getElementById('mockCodeInput');
    if (ed) {
      attachIdeEditor(
        ed,
        document.getElementById('mockEditorGutter'),
        document.getElementById('mockCursorPos'),
        (val) => {
          exam.codeDrafts[crId] = val;
          persist();
        },
        () => runGcc(crId)
      );
    }
  }

  document.getElementById('btnGradeAllMockGcc')?.addEventListener('click', async () => {
    for (const id of exam.codeIds) {
      const code = (exam.codeDrafts[id] || '').trim();
      if (!code || exam.codeReal[id]) continue;
      const tq = OFFICIAL_SEB_50.find((x) => x.id === id);
      if (!tq) continue;
      state.mockRunningId = id;
      state.mockRunStatus = `Đang chấm GCC cho ${id}…`;
      rerender();
      try {
        const res = await runRealTestSuite(code, REAL_TEST_CASES[id] || []);
        exam.codeReal[id] = res;
        if (!res.compileError && res.total > 0 && res.passed === res.total) {
          state.solvedCodeIds.add(id);
        }
      } catch (err) {
        exam.codeReal[id] = { networkError: err?.message || 'Timeout' };
      }
    }
    state.mockRunningId = null;
    state.mockRunStatus = '';
    syncAutoCompletion(state, mcqBank);
    persist();
    rerender();
  });
}
