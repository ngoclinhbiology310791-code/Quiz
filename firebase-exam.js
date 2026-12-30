(() => {
  const FB_KEY = "pdfquiz_firebase_v1";
  const PUB_CACHE_KEY = "pdfquiz_published_exams_v1";
  const DEVICE_ID_KEY = "pdfquiz_device_id_v1";

  const onlineState = {
    firebaseUrl: "",
    selectedKeys: new Set(),  // `${quizId}::${qId}::${idx}`
    bankItems: [],            // [{ key, quizId, quizTitle, q }]
    publishedExams: [],       // cached list of exam metadata
    activeExamId: null,
    activeExamObj: null,
    activeSubmissions: [],
    studentExam: null,
    studentDbUrl: ""
  };

  function core() {
    return window.PDFQuizCore;
  }

  function getDeviceId() {
    let id = localStorage.getItem(DEVICE_ID_KEY);
    if (!id) {
      id = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem(DEVICE_ID_KEY, id);
    }
    return id;
  }

  function normIdentityPart(str) {
    return String(str || "")
      .trim()
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, " ");
  }

  function makeCandidateKey(name, studentId) {
    return `${normIdentityPart(name)}||${normIdentityPart(studentId)}`;
  }

  function getDoneKey(examId) {
    return `pdfquiz_done_${examId}`;
  }

  function getLocalDoneRecord(examId) {
    try {
      const raw = localStorage.getItem(getDoneKey(examId));
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function setLocalDoneRecord(examId, rec) {
    try {
      localStorage.setItem(getDoneKey(examId), JSON.stringify(rec));
    } catch (_) {}
  }

  function clearLocalDoneRecord(examId) {
    try {
      localStorage.removeItem(getDoneKey(examId));
    } catch (_) {}
  }

  function normalizeDbUrl(raw) {
    let s = String(raw || "").trim();
    if (!s) return "";
    const m = s.match(/databaseURL["']?\s*[:=]\s*["'](https?:\/\/[^"']+)["']/i);
    if (m) s = m[1].trim();
    if (!/^https?:\/\//i.test(s) && s.includes(".")) {
      s = "https://" + s;
    }
    s = s.replace(/\/+$/, "").replace(/\.json$/i, "");
    return s;
  }

  function getConfiguredDbUrl() {
    const cfgDefault = normalizeDbUrl(window.APP_CONFIG && window.APP_CONFIG.firebaseDbUrl);
    const saved = normalizeDbUrl(onlineState.firebaseUrl);
    return saved || cfgDefault || "";
  }

  function getEffectiveDbUrlForStudent() {
    const params = new URLSearchParams(window.location.search);
    const dbParam = params.get("db");
    if (dbParam) return normalizeDbUrl(dbParam);
    return getConfiguredDbUrl();
  }

  function buildShareLink(examId) {
    const base = window.location.origin + window.location.pathname;
    const cfgDefault = normalizeDbUrl(window.APP_CONFIG && window.APP_CONFIG.firebaseDbUrl);
    const curUrl = getConfiguredDbUrl();
    const u = new URL(base);
    u.searchParams.set("exam", examId);
    if (curUrl && curUrl !== cfgDefault) {
      const hostOnly = curUrl.replace(/^https?:\/\//i, "");
      u.searchParams.set("db", hostOnly);
    }
    return u.toString();
  }

  function genExamCode() {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let out = "";
    for (let i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
    return out;
  }

  async function fbRequest(dbUrl, path, method = "GET", bodyObj = null) {
    const cleanBase = normalizeDbUrl(dbUrl);
    if (!cleanBase) throw new Error("Chưa cấu hình Firebase Realtime Database URL.");
    const url = `${cleanBase}/${path.replace(/^\/+/, "")}.json`;
    const opts = { method, headers: {} };
    if (bodyObj !== null) {
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(bodyObj);
    }
    const res = await fetch(url, opts);
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const msg = (data && data.error) ? String(data.error) : `Firebase HTTP ${res.status}`;
      if (/permission denied/i.test(msg) || res.status === 401) {
        throw new Error("Permission denied — hãy dán Security Rules chuẩn trong ⚙️ Cài đặt vào Firebase Console rồi bấm Publish.");
      }
      throw new Error(msg);
    }
    return data;
  }

  // ==================== INIT & SETTINGS BINDING ====================
  function init() {
    const c = core();
    if (!c) return;
    const savedFb = c.loadJson(FB_KEY, { url: "" });
    onlineState.firebaseUrl = normalizeDbUrl(savedFb.url || (window.APP_CONFIG && window.APP_CONFIG.firebaseDbUrl) || "");
    onlineState.publishedExams = c.loadJson(PUB_CACHE_KEY, []);

    bindFirebaseSettings();
    bindBankEvents();
    bindScoresEvents();
    bindStudentEvents();
    renderFirebaseNotice();

    const params = new URLSearchParams(window.location.search);
    const examId = (params.get("exam") || "").trim();
    if (examId) {
      enterStudentMode(examId);
    }
  }

  function bindFirebaseSettings() {
    const c = core();
    const { $, toast, saveJson } = c;

    $("#btnSettings").addEventListener("click", () => {
      $("#firebaseUrlInput").value = getConfiguredDbUrl();
      $("#fbTestStatus").textContent = "";
    });

    $("#btnSaveSettings").addEventListener("click", () => {
      const raw = $("#firebaseUrlInput").value;
      const norm = normalizeDbUrl(raw);
      onlineState.firebaseUrl = norm;
      saveJson(FB_KEY, { url: norm });
      renderFirebaseNotice();
    });

    $("#btnTestFirebase").addEventListener("click", async () => {
      const testUrl = normalizeDbUrl($("#firebaseUrlInput").value);
      const st = $("#fbTestStatus");
      if (!testUrl) {
        st.textContent = "Hãy dán URL Firebase Realtime Database trước.";
        return;
      }
      st.textContent = "⏳ Đang kiểm tra kết nối Firebase...";
      $("#btnTestFirebase").disabled = true;
      try {
        await fbRequest(testUrl, "exams", "GET");
        st.textContent = "✅ Kết nối thành công! Có thể xuất link thi & thu bảng điểm.";
        onlineState.firebaseUrl = testUrl;
        saveJson(FB_KEY, { url: testUrl });
        renderFirebaseNotice();
      } catch (err) {
        st.textContent = "❌ " + err.message;
      } finally {
        $("#btnTestFirebase").disabled = false;
      }
    });

    $("#btnCopyFbRules").addEventListener("click", async () => {
      const rulesText = $("#fbRulesCode").textContent.trim();
      try {
        await navigator.clipboard.writeText(rulesText);
        toast("Đã copy Security Rules! Dán vào Firebase Console → Realtime Database → Rules → Publish.");
      } catch (_) {
        toast("Không copy tự động được — hãy bôi đen đoạn JSON Rules để copy.");
      }
    });

    $("#btnCloseSubModal").addEventListener("click", () => { $("#subDetailModal").hidden = true; });
    $("#subDetailModal").addEventListener("click", (e) => {
      if (e.target.id === "subDetailModal") $("#subDetailModal").hidden = true;
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") $("#subDetailModal").hidden = true;
    });
  }

  function renderFirebaseNotice() {
    const c = core();
    const { $, esc } = c;
    const url = getConfiguredDbUrl();
    const el = $("#fbStatusNotice");
    if (el) {
      el.innerHTML = url
        ? `✅ Đã kết nối Firebase: <code>${esc(url.replace(/^https?:\/\//i, ""))}</code>`
        : `⚠️ Chưa kết nối Firebase Realtime Database. Bấm <b>⚙️ Cài đặt</b> ở góc trên để dán Database URL miễn phí.`;
    }
    const warn = $("#scoresFbWarn");
    if (warn) {
      warn.hidden = !!url;
      warn.innerHTML = `⚠️ Chưa có Firebase Realtime Database URL. Hãy bấm <b>🔥 Cấu hình Firebase</b> để dán URL và tải bảng điểm online.`;
    }
  }

  // ==================== TAB 5: QUESTION BANK & PUBLISH ====================
  function bindBankEvents() {
    const c = core();
    const { $, toast, switchView, updateBadges, renderEditor } = c;

    const acChk = $("#pubAntiCheat");
    const maxField = $("#pubMaxViolField");
    if (acChk && maxField) {
      const syncMaxField = () => { maxField.hidden = !acChk.checked; };
      acChk.addEventListener("change", syncMaxField);
      syncMaxField();
    }

    $("#btnPublishFromEd").addEventListener("click", () => {
      const qz = c.state.currentQuiz;
      if (!qz || !qz.questions.length) {
        toast("Chưa có câu hỏi nào trong bộ đề hiện tại.");
        return;
      }
      rebuildBankIndex();
      onlineState.selectedKeys.clear();
      onlineState.bankItems.forEach((it) => {
        if (it.quizId === qz.id) onlineState.selectedKeys.add(it.key);
      });
      $("#pubTitle").value = qz.title || "";
      switchView("bank");
      toast(`Đã chọn sẵn toàn bộ ${onlineState.selectedKeys.size} câu từ bộ đề hiện tại!`);
    });

    $("#bankFilterQuiz").addEventListener("change", renderBankList);
    $("#bankFilterLevel").addEventListener("change", renderBankList);
    $("#bankSearch").addEventListener("input", renderBankList);

    $("#btnBankSelectAll").addEventListener("click", () => {
      getFilteredBankItems().forEach((it) => onlineState.selectedKeys.add(it.key));
      renderBankList();
      updateBankSelectionSummary();
    });

    $("#btnBankClearSel").addEventListener("click", () => {
      onlineState.selectedKeys.clear();
      renderBankList();
      updateBankSelectionSummary();
    });

    $("#btnBankRandomDraw").addEventListener("click", () => {
      const pool = getFilteredBankItems();
      const wantEasy = Math.max(0, parseInt($("#drawEasy").value, 10) || 0);
      const wantMed = Math.max(0, parseInt($("#drawMed").value, 10) || 0);
      const wantHard = Math.max(0, parseInt($("#drawHard").value, 10) || 0);
      if (wantEasy + wantMed + wantHard <= 0) {
        toast("Hãy nhập ít nhất 1 câu cần rút ở ma trận Dễ / Vận dụng / Phân tích.");
        return;
      }
      const shuffle = (a) => {
        const x = [...a];
        for (let i = x.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [x[i], x[j]] = [x[j], x[i]];
        }
        return x;
      };
      const pick = (lv, n) => shuffle(pool.filter((it) => (it.q.level || "medium") === lv)).slice(0, n);
      const picked = [...pick("easy", wantEasy), ...pick("medium", wantMed), ...pick("hard", wantHard)];
      if (!picked.length) {
        toast("Không có đủ câu hỏi trong bộ lọc hiện tại để rút.");
        return;
      }
      onlineState.selectedKeys.clear();
      picked.forEach((it) => onlineState.selectedKeys.add(it.key));
      renderBankList();
      updateBankSelectionSummary();
      toast(`Đã rút ngẫu nhiên ${picked.length} câu theo ma trận!`);
    });

    $("#btnSendSelToEditor").addEventListener("click", () => {
      const picked = getSelectedBankQuestions();
      if (!picked.length) {
        toast("Chưa chọn câu hỏi nào trong ngân hàng.");
        return;
      }
      const title = $("#pubTitle").value.trim() || `Bộ đề chọn lọc (${picked.length} câu)`;
      c.state.currentQuiz = {
        id: c.uid("quiz"),
        title,
        domain: "general",
        createdAt: new Date().toISOString(),
        specSummary: `Chọn lọc từ Ngân hàng · ${picked.length} câu`,
        questions: picked
      };
      updateBadges();
      renderEditor();
      switchView("editor");
      toast(`Đã chuyển ${picked.length} câu sang tab Duyệt & Sửa đề!`);
    });

    $("#btnPublishFirebase").addEventListener("click", publishExamToFirebase);
  }

  function rebuildBankIndex() {
    const c = core();
    const sources = [];
    const seenQuizIds = new Set();
    if (c.state.currentQuiz && c.state.currentQuiz.questions.length) {
      sources.push(c.state.currentQuiz);
      seenQuizIds.add(c.state.currentQuiz.id);
    }
    (c.state.library || []).forEach((qz) => {
      if (!seenQuizIds.has(qz.id) && qz.questions && qz.questions.length) {
        sources.push(qz);
        seenQuizIds.add(qz.id);
      }
    });

    const items = [];
    sources.forEach((qz) => {
      qz.questions.forEach((q, idx) => {
        const qid = q.id || `q_${idx + 1}`;
        items.push({
          key: `${qz.id}::${qid}::${idx}`,
          quizId: qz.id,
          quizTitle: qz.title || "Bộ đề chưa đặt tên",
          q: { ...q, id: qid }
        });
      });
    });
    onlineState.bankItems = items;

    const validSet = new Set(items.map((x) => x.key));
    [...onlineState.selectedKeys].forEach((k) => { if (!validSet.has(k)) onlineState.selectedKeys.delete(k); });

    const sel = c.$("#bankFilterQuiz");
    const prevVal = sel.value || "all";
    sel.innerHTML = `<option value="all">Tất cả bộ đề (${sources.length} bộ · ${items.length} câu)</option>`
      + sources.map((qz) => `<option value="${c.esc(qz.id)}">${c.esc(qz.title)} (${qz.questions.length} câu)</option>`).join("");
    sel.value = [...sel.options].some((o) => o.value === prevVal) ? prevVal : "all";
  }

  function getFilteredBankItems() {
    const c = core();
    const qzFilter = c.$("#bankFilterQuiz").value;
    const lvFilter = c.$("#bankFilterLevel").value;
    const kw = (c.$("#bankSearch").value || "").trim().toLowerCase();
    return onlineState.bankItems.filter((it) => {
      if (qzFilter !== "all" && it.quizId !== qzFilter) return false;
      if (lvFilter !== "all" && (it.q.level || "medium") !== lvFilter) return false;
      if (!kw) return true;
      const blob = `${it.quizTitle} ${it.q.stem} ${(it.q.options || []).join(" ")} ${it.q.explanation || ""} ${it.q.source_ref || ""}`.toLowerCase();
      return blob.includes(kw);
    });
  }

  function getSelectedBankQuestions() {
    return onlineState.bankItems
      .filter((it) => onlineState.selectedKeys.has(it.key))
      .map((it, idx) => ({
        ...JSON.parse(JSON.stringify(it.q)),
        id: `q${idx + 1}`
      }));
  }

  function renderBankView() {
    renderFirebaseNotice();
    rebuildBankIndex();
    renderBankList();
    updateBankSelectionSummary();
  }

  function renderBankList() {
    const c = core();
    const { $, esc } = c;
    const list = getFilteredBankItems();
    const el = $("#bankList");
    const lvText = { easy: "Nhớ / Hiểu", medium: "Vận dụng", hard: "Phân tích" };
    const letters = ["A", "B", "C", "D", "E"];

    $("#bankSummary").textContent = `Hiển thị ${list.length} / ${onlineState.bankItems.length} câu trong ngân hàng (Kho đề + Bộ đề đang mở).`;

    if (!onlineState.bankItems.length) {
      el.innerHTML = `<div class="empty-state">Ngân hàng câu hỏi đang trống. Hãy tạo bộ đề từ PDF (Bước 1) hoặc nạp đề mẫu rồi lưu vào Kho đề.</div>`;
      return;
    }
    if (!list.length) {
      el.innerHTML = `<div class="empty-state">Không có câu hỏi nào khớp bộ lọc.</div>`;
      return;
    }

    el.innerHTML = list.map((it) => {
      const checked = onlineState.selectedKeys.has(it.key);
      const q = it.q;
      return `<label class="bank-item ${checked ? "checked" : ""}" data-bkey="${esc(it.key)}">
        <input type="checkbox" ${checked ? "checked" : ""}>
        <div style="flex:1;min-width:0">
          <div class="row-gap wrap" style="margin-bottom:4px">
            <span class="tag ${q.level || "medium"}">${lvText[q.level] || "Vận dụng"}</span>
            <span class="small-muted">${esc(it.quizTitle)}</span>
          </div>
          <div style="font-weight:600;font-size:0.92rem">${esc(q.stem)}</div>
          <div class="small-muted" style="margin-top:4px">
            Đáp án: <b>${letters[q.answer] || "A"}. ${esc((q.options || [])[q.answer] || "")}</b>
            ${q.source_ref ? ` · 📖 ${esc(q.source_ref)}` : ""}
          </div>
        </div>
      </label>`;
    }).join("");

    el.querySelectorAll(".bank-item input").forEach((chk) => {
      chk.addEventListener("change", (e) => {
        const label = e.target.closest(".bank-item");
        const key = label.dataset.bkey;
        if (e.target.checked) onlineState.selectedKeys.add(key);
        else onlineState.selectedKeys.delete(key);
        label.classList.toggle("checked", e.target.checked);
        updateBankSelectionSummary();
      });
    });
  }

  function updateBankSelectionSummary() {
    const c = core();
    const { $ } = c;
    const picked = onlineState.bankItems.filter((it) => onlineState.selectedKeys.has(it.key));
    const n = picked.length;
    const eCnt = picked.filter((x) => x.q.level === "easy").length;
    const mCnt = picked.filter((x) => (x.q.level || "medium") === "medium").length;
    const hCnt = picked.filter((x) => x.q.level === "hard").length;

    $("#badgeBankSel").textContent = n;
    $("#bankSelTag").textContent = `${n} câu`;
    $("#bankSelBreakdown").innerHTML = n
      ? `Đã chọn <b>${n} câu</b> (Nhớ/Hiểu: <b>${eCnt}</b> · Vận dụng: <b>${mCnt}</b> · Phân tích: <b>${hCnt}</b>)`
      : `Chưa chọn câu nào. Hãy tick câu bên trái hoặc bấm <b>🎲 Rút tự động</b>.`;
  }

  async function publishExamToFirebase() {
    const c = core();
    const { $, esc, toast, saveJson, openSettings, switchView } = c;
    const dbUrl = getConfiguredDbUrl();
    if (!dbUrl) {
      toast("Chưa cấu hình Firebase Database URL. Hãy dán URL vào ⚙️ Cài đặt trước.");
      openSettings();
      return;
    }
    const questions = getSelectedBankQuestions();
    if (!questions.length) {
      toast("Hãy chọn ít nhất 1 câu hỏi trong Ngân hàng trước khi xuất link!");
      return;
    }
    const title = $("#pubTitle").value.trim() || `Đề thi Online (${questions.length} câu)`;
    const minutes = Math.max(1, parseInt($("#pubMinutes").value, 10) || 20);
    const accessCode = $("#pubAccessCode").value.trim();
    const limitOneAttempt = $("#pubLimitOne").checked;
    const antiCheat = $("#pubAntiCheat").checked;
    const maxViolations = antiCheat ? Math.max(0, parseInt($("#pubMaxViolations").value, 10) || 0) : 0;
    const examId = genExamCode();

    const examPayload = {
      id: examId,
      title,
      status: "open",
      createdAt: new Date().toISOString(),
      minutes,
      accessCode,
      shuffleQ: $("#pubShuffleQ").checked,
      shuffleOpt: $("#pubShuffleOpt").checked,
      showExplainAfter: $("#pubShowExplain").checked,
      requireId: $("#pubRequireId").checked,
      limitOneAttempt,
      antiCheat,
      maxViolations,
      totalQuestions: questions.length,
      questions
    };

    const btn = $("#btnPublishFirebase");
    btn.disabled = true;
    btn.textContent = "⏳ Đang xuất bản lên Firebase...";

    try {
      await fbRequest(dbUrl, `exams/${examId}`, "PUT", examPayload);
      const shareUrl = buildShareLink(examId);

      const meta = {
        id: examId,
        title,
        status: "open",
        createdAt: examPayload.createdAt,
        minutes,
        totalQuestions: questions.length
      };
      onlineState.publishedExams = [meta, ...onlineState.publishedExams.filter((x) => x.id !== examId)];
      saveJson(PUB_CACHE_KEY, onlineState.publishedExams);

      const securityTags = [
        limitOneAttempt ? "🔒 1 lượt/thí sinh" : "Không giới hạn lượt",
        antiCheat ? (maxViolations > 0 ? `🛡️ Chống chuyển tab (tự nộp lần ${maxViolations})` : "🛡️ Ghi nhận chuyển tab") : "Không giám sát tab"
      ].join(" · ");

      const box = $("#pubResultBox");
      box.hidden = false;
      const qrSrc = `https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=${encodeURIComponent(shareUrl)}`;
      box.innerHTML = `
        <div style="font-weight:800;margin-bottom:4px">✅ Đã xuất bản thành công · Mã phòng: <code>${esc(examId)}</code></div>
        <div class="small-muted">${esc(securityTags)}</div>
        <input type="text" id="pubShareUrlInput" class="share-link-box" readonly value="${esc(shareUrl)}">
        <div class="row-gap wrap">
          <button id="btnCopyShareLink" type="button" class="btn-primary sm">📋 Copy link gửi thi</button>
          <a href="${esc(shareUrl)}" target="_blank" rel="noopener" class="btn-secondary sm" style="text-decoration:none">👁️ Mở thử phòng thi</a>
          <button id="btnJumpScoreboard" type="button" class="btn-ghost sm">📊 Xem bảng điểm</button>
        </div>
        <div class="qr-wrap">
          <img src="${esc(qrSrc)}" alt="QR phòng thi ${esc(examId)}">
          <div class="small-muted"><b>Quét mã QR để vào thi trên điện thoại</b><br>Mã đề: <b>${esc(examId)}</b> · ${questions.length} câu · ${minutes} phút${accessCode ? `<br>Mã vào phòng: <b>${esc(accessCode)}</b>` : ""}</div>
        </div>
      `;

      $("#btnCopyShareLink").addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(shareUrl);
          toast("Đã copy link thi online! Dán gửi Zalo / Messenger ngay.");
        } catch (_) {
          $("#pubShareUrlInput").select();
          toast("Đã chọn link — hãy bấm Ctrl+C để sao chép.");
        }
      });
      $("#btnJumpScoreboard").addEventListener("click", () => {
        onlineState.activeExamId = examId;
        switchView("scores");
      });

      toast(`Xuất bản thành công phòng thi ${examId}!`);
    } catch (err) {
      console.error(err);
      toast("Lỗi xuất bản Firebase: " + err.message, 5000);
    } finally {
      btn.disabled = false;
      btn.textContent = "🚀 Xuất bản Firebase & Tạo link 1-click";
    }
  }

  // ==================== TAB 6: ONLINE SCOREBOARD ====================
  function bindScoresEvents() {
    const c = core();
    const { $, openSettings } = c;
    $("#btnSyncExams").addEventListener("click", () => syncPublishedExams(true));
    $("#btnGoFirebaseCfg").addEventListener("click", openSettings);
  }

  async function renderScoresView() {
    renderFirebaseNotice();
    await syncPublishedExams(false);
  }

  async function syncPublishedExams(showToastMsg) {
    const c = core();
    const { $, esc, toast, saveJson } = c;
    const dbUrl = getConfiguredDbUrl();
    const listEl = $("#publishedExamList");

    if (!dbUrl) {
      listEl.innerHTML = `<div class="empty-state">Chưa kết nối Firebase.</div>`;
      return;
    }

    listEl.innerHTML = `<div class="empty-state">⏳ Đang đồng bộ danh sách kỳ thi...</div>`;
    try {
      const data = await fbRequest(dbUrl, "exams", "GET");
      const arr = [];
      if (data && typeof data === "object") {
        for (const [id, ex] of Object.entries(data)) {
          if (ex && typeof ex === "object") {
            arr.push({
              id: ex.id || id,
              title: ex.title || `Đề ${id}`,
              status: ex.status || "open",
              createdAt: ex.createdAt || "",
              minutes: ex.minutes || 20,
              totalQuestions: (ex.questions && ex.questions.length) || ex.totalQuestions || 0,
              raw: ex
            });
          }
        }
      }
      arr.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      onlineState.publishedExams = arr;
      saveJson(PUB_CACHE_KEY, arr.map(({ raw, ...meta }) => meta));

      if (!arr.length) {
        listEl.innerHTML = `<div class="empty-state">Chưa có kỳ thi nào trên Firebase. Sang tab <b>5. Ngân hàng &amp; Xuất link</b> để tạo phòng thi đầu tiên.</div>`;
        $("#scoresDetailArea").innerHTML = `<div class="empty-state">Chưa có dữ liệu kỳ thi.</div>`;
        return;
      }

      if (!onlineState.activeExamId || !arr.some((x) => x.id === onlineState.activeExamId)) {
        onlineState.activeExamId = arr[0].id;
      }
      renderPublishedExamList();
      await loadExamSubmissions(onlineState.activeExamId);
      if (showToastMsg) toast(`Đã đồng bộ ${arr.length} kỳ thi từ Firebase!`);
    } catch (err) {
      console.error(err);
      listEl.innerHTML = `<div class="empty-state">❌ ${esc(err.message)}</div>`;
    }
  }

  function renderPublishedExamList() {
    const c = core();
    const { $, esc } = c;
    const listEl = $("#publishedExamList");
    listEl.innerHTML = onlineState.publishedExams.map((ex) => `
      <button class="pub-exam-item ${ex.id === onlineState.activeExamId ? "active" : ""}" data-exid="${esc(ex.id)}">
        <div class="row-between">
          <code>${esc(ex.id)}</code>
          <span class="tag ${ex.status === "closed" ? "hard" : "easy"}">${ex.status === "closed" ? "🔒 Đã đóng" : "🟢 Đang mở"}</span>
        </div>
        <div style="font-weight:700;margin-top:6px;font-size:0.9rem">${esc(ex.title)}</div>
        <div class="small-muted" style="margin-top:3px">${ex.totalQuestions} câu · ${ex.minutes} phút</div>
      </button>
    `).join("");

    listEl.querySelectorAll("[data-exid]").forEach((btn) => {
      btn.addEventListener("click", () => {
        onlineState.activeExamId = btn.dataset.exid;
        renderPublishedExamList();
        loadExamSubmissions(onlineState.activeExamId);
      });
    });
  }

  async function loadExamSubmissions(examId) {
    const c = core();
    const { $, esc, toast, formatDuration } = c;
    const dbUrl = getConfiguredDbUrl();
    const area = $("#scoresDetailArea");
    area.innerHTML = `<div class="empty-state">⏳ Đang tải bảng điểm kỳ thi <b>${esc(examId)}</b>...</div>`;

    try {
      const [examObj, subsObj] = await Promise.all([
        fbRequest(dbUrl, `exams/${examId}`, "GET"),
        fbRequest(dbUrl, `submissions/${examId}`, "GET")
      ]);
      if (!examObj) throw new Error("Không tìm thấy dữ liệu kỳ thi trên Firebase.");

      const subs = [];
      if (subsObj && typeof subsObj === "object") {
        for (const [sid, s] of Object.entries(subsObj)) {
          if (s && typeof s === "object") subs.push({ sid, ...s });
        }
      }
      subs.sort((a, b) => (Number(b.score10 || 0) - Number(a.score10 || 0)) || (Number(a.elapsedSec || 0) - Number(b.elapsedSec || 0)));

      onlineState.activeExamObj = examObj;
      onlineState.activeSubmissions = subs;

      const shareUrl = buildShareLink(examId);
      const isClosed = examObj.status === "closed";
      const totalSubs = subs.length;
      const avg10 = totalSubs ? (subs.reduce((s, x) => s + Number(x.score10 || 0), 0) / totalSubs).toFixed(2) : "—";
      const max10 = totalSubs ? Math.max(...subs.map((x) => Number(x.score10 || 0))).toFixed(1) : "—";
      const passRate = totalSubs ? Math.round((subs.filter((x) => Number(x.score10 || 0) >= 5).length / totalSubs) * 100) + "%" : "—";
      const cheatCount = subs.filter((x) => Number(x.violations || 0) > 0).length;

      const qs = examObj.questions || [];
      const itemStats = qs.map((q, idx) => {
        const qid = q.id || `q${idx + 1}`;
        let attempts = 0;
        let okCnt = 0;
        subs.forEach((s) => {
          const found = Array.isArray(s.detail) ? s.detail.find((d) => d.qId === qid) : null;
          if (found) {
            attempts += 1;
            if (found.ok) okCnt += 1;
          }
        });
        const acc = attempts ? Math.round((okCnt / attempts) * 100) : null;
        return { idx: idx + 1, q, attempts, okCnt, acc };
      }).sort((a, b) => (a.acc === null ? 999 : a.acc) - (b.acc === null ? 999 : b.acc));

      area.innerHTML = `
        <div class="row-between wrap" style="margin-bottom:10px">
          <div>
            <div class="row-gap wrap">
              <code>${esc(examId)}</code>
              <span class="tag ${isClosed ? "hard" : "easy"}">${isClosed ? "🔒 Phòng thi đang đóng" : "🟢 Phòng thi đang mở"}</span>
              ${examObj.limitOneAttempt ? `<span class="tag accent">🔒 1 lượt/thí sinh</span>` : ""}
              ${examObj.antiCheat ? `<span class="tag medium">🛡️ Chống chuyển tab${examObj.maxViolations > 0 ? ` (max ${examObj.maxViolations})` : ""}</span>` : ""}
              ${examObj.accessCode ? `<span class="tag">🔑 Mã: ${esc(examObj.accessCode)}</span>` : ""}
            </div>
            <h3 style="margin-top:6px;font-size:1.15rem">${esc(examObj.title)}</h3>
          </div>
          <div class="row-gap wrap">
            <button id="btnRefreshSubs" class="btn-secondary sm">🔄 Làm mới điểm</button>
            <button id="btnCopyExamUrl" class="btn-primary sm">📋 Copy link thi</button>
            <button id="btnToggleExamStatus" class="btn-ghost sm">${isClosed ? "🔓 Mở lại phòng" : "🔒 Đóng phòng thi"}</button>
            <button id="btnExportScoresCsv" class="btn-ghost sm">⬇ Excel (.csv)</button>
            <button id="btnDeleteExam" class="btn-ghost sm">🗑️ Xóa đề</button>
          </div>
        </div>

        <div class="kpi-grid">
          <div class="kpi-box"><div class="kpi-val">${totalSubs}</div><div class="kpi-lbl">Lượt nộp bài</div></div>
          <div class="kpi-box"><div class="kpi-val">${avg10}</div><div class="kpi-lbl">Điểm TB (/10)</div></div>
          <div class="kpi-box"><div class="kpi-val">${max10}</div><div class="kpi-lbl">Điểm cao nhất</div></div>
          <div class="kpi-box"><div class="kpi-val">${passRate}</div><div class="kpi-lbl">Tỷ lệ đạt (&ge; 5.0)</div></div>
          <div class="kpi-box"><div class="kpi-val" style="color:${cheatCount ? "var(--bad)" : "var(--ok)"}">${cheatCount}</div><div class="kpi-lbl">Bài có rời tab</div></div>
        </div>

        <h3 style="margin-top:14px">📋 Bảng điểm thí sinh (${totalSubs} lượt)</h3>
        <p class="small-muted" style="margin:3px 0 6px">Nếu thí sinh gặp sự cố mạng và bạn muốn cho thi lại (khi bật giới hạn 1 lượt), bấm nút <b>🗑️</b> ở dòng tương ứng để xóa lượt cũ.</p>
        ${totalSubs ? `
          <div class="table-wrap">
            <table class="score-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Họ và tên</th>
                  <th>Mã / Đơn vị</th>
                  <th>Điểm (/10)</th>
                  <th>Đúng</th>
                  <th>Rời tab</th>
                  <th>Thời gian</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                ${subs.map((s, idx) => {
                  const v = Number(s.violations || 0);
                  const vTag = v === 0
                    ? `<span class="tag easy">0</span>`
                    : `<span class="tag ${s.autoSubmittedByCheat ? "hard" : "medium"}">${s.autoSubmittedByCheat ? `⛔ ${v} (Tự nộp)` : `⚠️ ${v} lần`}</span>`;
                  return `<tr>
                    <td>${idx + 1}</td>
                    <td><b>${esc(s.name || "(Ẩn danh)")}</b><div class="small-muted" style="font-size:0.75rem">${s.submittedAt ? new Date(s.submittedAt).toLocaleString("vi-VN") : ""}</div></td>
                    <td>${esc(s.studentId || "—")}</td>
                    <td><b style="color:var(--accent)">${esc(s.score10)}</b></td>
                    <td>${esc(s.correct)}/${esc(s.total)} (${esc(s.pct)}%)</td>
                    <td>${vTag}</td>
                    <td>${formatDuration(s.elapsedSec || 0)}</td>
                    <td class="row-gap">
                      <button class="btn-ghost sm" data-viewsub="${idx}">👁️ Xem</button>
                      <button class="btn-ghost sm" data-delsub="${esc(s.sid)}" title="Xóa lượt nộp này (cho phép thí sinh thi lại)">🗑️</button>
                    </td>
                  </tr>`;
                }).join("")}
              </tbody>
            </table>
          </div>
        ` : `<div class="empty-state" style="margin-top:8px">Chưa có thí sinh nào nộp bài cho phòng thi <b>${esc(examId)}</b>. Hãy bấm <b>📋 Copy link thi</b> gửi cho người thi!</div>`}

        ${totalSubs ? `
          <h3 style="margin-top:18px">🎯 Phân tích câu hay sai nhất (Item Analysis)</h3>
          <p class="small-muted" style="margin:4px 0 8px">Sắp xếp từ câu có tỷ lệ trả lời đúng thấp nhất đến cao nhất để nhanh chóng thấy phần kiến thức người thi hay nhầm.</p>
          <div class="table-wrap">
            <table class="score-table">
              <thead>
                <tr>
                  <th>Câu</th>
                  <th>Nội dung câu hỏi &amp; Trích dẫn</th>
                  <th style="min-width:130px">Tỷ lệ đúng</th>
                </tr>
              </thead>
              <tbody>
                ${itemStats.map((it) => {
                  const pctVal = it.acc === null ? 0 : it.acc;
                  const barCls = pctVal < 50 ? "low" : (pctVal < 75 ? "mid" : "");
                  return `<tr>
                    <td><b>#${it.idx}</b></td>
                    <td>
                      <div>${esc(it.q.stem)}</div>
                      ${it.q.source_ref ? `<div class="small-muted">📖 ${esc(it.q.source_ref)}</div>` : ""}
                    </td>
                    <td>
                      <b>${it.acc === null ? "—" : `${it.acc}%`}</b> <span class="small-muted">(${it.okCnt}/${it.attempts})</span>
                      <div class="item-bar"><div class="item-bar-fill ${barCls}" style="width:${pctVal}%"></div></div>
                    </td>
                  </tr>`;
                }).join("")}
              </tbody>
            </table>
          </div>
        ` : ""}
      `;

      $("#btnRefreshSubs").addEventListener("click", () => loadExamSubmissions(examId));
      $("#btnCopyExamUrl").addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(shareUrl);
          toast("Đã copy link phòng thi!");
        } catch (_) {
          prompt("Copy link phòng thi bên dưới:", shareUrl);
        }
      });
      $("#btnToggleExamStatus").addEventListener("click", async () => {
        const nextStatus = isClosed ? "open" : "closed";
        try {
          await fbRequest(dbUrl, `exams/${examId}/status`, "PUT", nextStatus);
          toast(nextStatus === "closed" ? "Đã đóng phòng thi!" : "Đã mở lại phòng thi!");
          await syncPublishedExams(false);
        } catch (err) {
          toast("Không đổi được trạng thái: " + err.message);
        }
      });
      $("#btnExportScoresCsv").addEventListener("click", () => exportScoresCsv(examObj, subs));
      $("#btnDeleteExam").addEventListener("click", async () => {
        if (!confirm(`Xóa vĩnh viễn kỳ thi "${examObj.title}" (${examId}) và toàn bộ bảng điểm trên Firebase?`)) return;
        try {
          await Promise.all([
            fbRequest(dbUrl, `exams/${examId}`, "DELETE"),
            fbRequest(dbUrl, `submissions/${examId}`, "DELETE")
          ]);
          onlineState.activeExamId = null;
          toast("Đã xóa kỳ thi và bảng điểm trên Firebase.");
          await syncPublishedExams(false);
        } catch (err) {
          toast("Lỗi xóa kỳ thi: " + err.message);
        }
      });

      area.querySelectorAll("[data-viewsub]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const sub = subs[Number(btn.dataset.viewsub)];
          openSubmissionDetailModal(examObj, sub);
        });
      });

      area.querySelectorAll("[data-delsub]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const sid = btn.dataset.delsub;
          const target = subs.find((x) => x.sid === sid);
          if (!confirm(`Xóa lượt nộp của "${target ? target.name : sid}"? Thí sinh này sẽ được phép làm lại 1 lượt mới.`)) return;
          try {
            await fbRequest(dbUrl, `submissions/${examId}/${sid}`, "DELETE");
            toast("Đã xóa lượt nộp! Thí sinh có thể tải lại link để làm lại.");
            await loadExamSubmissions(examId);
          } catch (err) {
            toast("Lỗi xóa lượt nộp: " + err.message);
          }
        });
      });
    } catch (err) {
      console.error(err);
      area.innerHTML = `<div class="empty-state">❌ ${esc(err.message)}</div>`;
    }
  }

  function openSubmissionDetailModal(examObj, sub) {
    const c = core();
    const { $, esc, formatDuration } = c;
    const letters = ["A", "B", "C", "D", "E"];
    $("#subModalTitle").textContent = `Bài làm: ${sub.name || "(Ẩn danh)"} — ${sub.score10} điểm (${sub.correct}/${sub.total})`;
    const qs = examObj.questions || [];
    const detailMap = new Map();
    (sub.detail || []).forEach((d) => detailMap.set(d.qId, d));

    const logs = Array.isArray(sub.violationLogs) ? sub.violationLogs : [];
    const violHtml = Number(sub.violations || 0) > 0
      ? `<div class="proctor-warn-log">
          <b>${sub.autoSubmittedByCheat ? "⛔ Tự động nộp do vi phạm quy chế" : "⚠️ Nhật ký rời màn hình"}: ${sub.violations} lần</b>
          ${logs.length ? `<ul>${logs.map((lg, idx) => `<li>Lần ${idx + 1} (${lg.at ? new Date(lg.at).toLocaleTimeString("vi-VN") : "—"}): ${esc(lg.reason || "Rời màn hình thi")}</li>`).join("")}</ul>` : ""}
        </div>`
      : `<div class="small-muted" style="margin-bottom:8px">🛡️ Giám sát: <b>0 lần rời tab</b> (Nghiêm túc)</div>`;

    $("#subModalBody").innerHTML = `
      <div class="small-muted" style="margin-bottom:8px">
        Mã / Đơn vị: <b>${esc(sub.studentId || "—")}</b> · Thời gian: <b>${formatDuration(sub.elapsedSec || 0)}</b> ·
        Nộp lúc: <b>${sub.submittedAt ? new Date(sub.submittedAt).toLocaleString("vi-VN") : "—"}</b>
      </div>
      ${violHtml}
      ${qs.map((q, idx) => {
        const qid = q.id || `q${idx + 1}`;
        const rec = detailMap.get(qid);
        const pickedOrig = rec ? rec.pickedOrig : null;
        const ok = rec ? !!rec.ok : false;
        return `<div class="review-item ${ok ? "ok" : "bad"}">
          <div class="row-between wrap">
            <b>Câu ${idx + 1}. ${esc(q.stem)}</b>
            <span class="tag ${ok ? "easy" : "hard"}">${ok ? "✅ Đúng" : (pickedOrig === null ? "⚪ Bỏ trống" : "❌ Sai")}</span>
          </div>
          <div class="small-muted" style="margin-top:6px">
            Thí sinh chọn: <b>${pickedOrig !== null && q.options[pickedOrig] !== undefined ? `${letters[pickedOrig]}. ${esc(q.options[pickedOrig])}` : "(Chưa chọn)"}</b><br>
            Đáp án đúng: <b>${letters[q.answer]}. ${esc(q.options[q.answer])}</b>
          </div>
          ${q.explanation ? `<div class="rev-explain"><b>💡 Giải thích:</b> ${esc(q.explanation)}${q.source_ref ? `<br><span class="small-muted">📖 ${esc(q.source_ref)}</span>` : ""}</div>` : ""}
        </div>`;
      }).join("")}
    `;
    $("#subDetailModal").hidden = false;
  }

  function exportScoresCsv(examObj, subs) {
    const c = core();
    const { downloadFile, slugify, formatDuration, toast } = c;
    if (!subs.length) return toast("Chưa có lượt nộp bài nào để xuất.");
    const cell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = [["STT", "Ho_ten", "Ma_Don_vi", "Diem_10", "So_cau_dung", "Tong_so_cau", "Ty_le_%", "So_lan_roi_tab", "Tu_dong_nop_vi_pham", "Thoi_gian", "Luc_nop"]];
    subs.forEach((s, i) => {
      rows.push([
        i + 1, s.name || "", s.studentId || "", s.score10, s.correct, s.total, s.pct,
        Number(s.violations || 0),
        s.autoSubmittedByCheat ? "Có" : "Không",
        formatDuration(s.elapsedSec || 0),
        s.submittedAt ? new Date(s.submittedAt).toLocaleString("vi-VN") : ""
      ]);
    });
    const csv = "\uFEFF" + rows.map((r) => r.map(cell).join(",")).join("\r\n");
    downloadFile(`bang-diem-${slugify(examObj.title)}.csv`, csv, "text/csv;charset=utf-8");
    toast("Đã xuất bảng điểm CSV (gồm cột số lần rời tab)!");
  }

  // ==================== STUDENT ONLINE EXAM MODE (?exam=...) ====================
  function bindStudentEvents() {
    const c = core();
    const { $, toast, switchView, startQuizSession } = c;

    $("#btnStudentStart").addEventListener("click", async () => {
      const ex = onlineState.studentExam;
      if (!ex) return;
      if (ex.status === "closed") {
        toast("Phòng thi này đã đóng.");
        return;
      }
      const name = $("#stuNameInput").value.trim();
      const studentId = $("#stuIdInput").value.trim();
      const pin = $("#stuPinInput").value.trim();
      if (!name) {
        toast("Vui lòng nhập Họ và tên trước khi bắt đầu làm bài.");
        $("#stuNameInput").focus();
        return;
      }
      if (ex.requireId && !studentId) {
        toast("Vui lòng nhập Mã học viên / Đơn vị / Lớp.");
        $("#stuIdInput").focus();
        return;
      }
      if (ex.accessCode && pin !== ex.accessCode) {
        toast("Mã mở phòng thi chưa đúng!");
        $("#stuPinInput").focus();
        return;
      }

      // Enforce 1-attempt limit against Firebase live before starting
      if (ex.limitOneAttempt) {
        const btn = $("#btnStudentStart");
        btn.disabled = true;
        btn.textContent = "⏳ Đang kiểm tra lượt thi trên hệ thống...";
        try {
          const dup = await findExistingAttempt(onlineState.studentDbUrl, ex.id, name, studentId);
          if (dup) {
            setLocalDoneRecord(ex.id, {
              name: dup.name || name,
              studentId: dup.studentId || studentId,
              score10: dup.score10,
              correct: dup.correct,
              total: dup.total,
              submittedAt: dup.submittedAt
            });
            showAlreadyDoneState(dup);
            toast("Bạn đã hoàn thành 1 lượt thi cho đề này và không thể thi lại.", 4500);
            return;
          }
        } catch (err) {
          console.error(err);
          toast("Không kiểm tra được lượt thi: " + err.message, 4500);
          return;
        } finally {
          btn.disabled = false;
          btn.textContent = "▶ Bắt đầu làm bài thi";
        }
      }

      switchView("quiz");
      startQuizSession(null, { exam: ex, student: { name, studentId } });
    });
  }

  async function findExistingAttempt(dbUrl, examId, name, studentId) {
    const subsObj = await fbRequest(dbUrl, `submissions/${examId}`, "GET");
    if (!subsObj || typeof subsObj !== "object") return null;
    const myDev = getDeviceId();
    const myCand = name ? makeCandidateKey(name, studentId) : "";
    for (const s of Object.values(subsObj)) {
      if (!s || typeof s !== "object") continue;
      if (s.deviceId && s.deviceId === myDev) return s;
      if (myCand) {
        const recKey = s.candidateKey || makeCandidateKey(s.name || "", s.studentId || "");
        if (recKey === myCand) return s;
      }
    }
    return null;
  }

  function showAlreadyDoneState(rec) {
    const c = core();
    const { $, esc } = c;
    const doneEl = $("#stuAlreadyDoneBanner");
    doneEl.hidden = false;
    doneEl.innerHTML = `
      ✅ <b>Bạn đã hoàn thành lượt thi của mình!</b><br>
      Thí sinh: <b>${esc(rec.name || "")}</b>${rec.studentId ? ` (${esc(rec.studentId)})` : ""}<br>
      Kết quả đã ghi nhận: <b>${esc(rec.correct)}/${esc(rec.total)} câu (${esc(rec.score10)} điểm)</b>${rec.submittedAt ? ` · Lúc ${new Date(rec.submittedAt).toLocaleString("vi-VN")}` : ""}.<br>
      <span class="small-muted">Kỳ thi này giới hạn tối đa <b>1 lượt thi / thí sinh</b>. Nếu gặp sự cố kỹ thuật cần thi lại, hãy liên hệ người tổ chức thi để xóa lượt cũ.</span>
    `;
    $("#stuFormWrap").hidden = true;
  }

  async function refreshStudentIntro() {
    const c = core();
    const { $ } = c;
    const ex = onlineState.studentExam;
    if (!ex) return;
    const isClosed = ex.status === "closed";
    $("#stuClosedBanner").hidden = !isClosed;
    $("#stuAlreadyDoneBanner").hidden = true;
    $("#stuFormWrap").hidden = isClosed;

    if (!isClosed && ex.limitOneAttempt) {
      const localRec = getLocalDoneRecord(ex.id);
      try {
        const remoteRec = await findExistingAttempt(
          onlineState.studentDbUrl,
          ex.id,
          localRec ? localRec.name : "",
          localRec ? localRec.studentId : ""
        );
        if (remoteRec) {
          setLocalDoneRecord(ex.id, {
            name: remoteRec.name,
            studentId: remoteRec.studentId,
            score10: remoteRec.score10,
            correct: remoteRec.correct,
            total: remoteRec.total,
            submittedAt: remoteRec.submittedAt
          });
          showAlreadyDoneState(remoteRec);
        } else if (localRec) {
          // Host deleted this student's submission on Firebase -> allow retake automatically!
          clearLocalDoneRecord(ex.id);
        }
      } catch (_) {
        if (localRec) showAlreadyDoneState(localRec);
      }
    }
  }

  async function enterStudentMode(examId) {
    const c = core();
    const { $, esc, switchView } = c;
    document.body.classList.add("student-mode");
    switchView("student");
    $("#studentLoading").hidden = false;
    $("#studentIntro").hidden = true;

    const dbUrl = getEffectiveDbUrlForStudent();
    onlineState.studentDbUrl = dbUrl;

    if (!dbUrl) {
      $("#studentLoading").innerHTML = `<div class="empty-state">❌ Link phòng thi thiếu địa chỉ dữ liệu Firebase. Vui lòng liên hệ người gửi đề để lấy đúng đường link đầy đủ.</div>`;
      return;
    }

    try {
      const exam = await fbRequest(dbUrl, `exams/${examId}`, "GET");
      if (!exam || !Array.isArray(exam.questions) || !exam.questions.length) {
        $("#studentLoading").innerHTML = `<div class="empty-state">❌ Không tìm thấy đề thi có mã <b>${esc(examId)}</b> (đề có thể đã bị xóa).</div>`;
        return;
      }
      onlineState.studentExam = exam;
      $("#studentLoading").hidden = true;
      $("#studentIntro").hidden = false;

      $("#stuExamCodeTag").textContent = `MÃ ĐỀ: ${exam.id || examId}`;
      $("#stuExamTitle").textContent = exam.title || "Bài kiểm tra trắc nghiệm";
      $("#stuExamMeta").innerHTML = `Số câu: <b>${exam.questions.length} câu</b> · Thời gian: <b>${exam.minutes || 20} phút</b> · Giải thích sau khi nộp: <b>${exam.showExplainAfter !== false ? "Có" : "Ẩn"}</b>`;

      const rulesLines = ["⏱️ Đồng hồ đếm ngược ngay khi bấm Bắt đầu. Đáp án & giải thích chi tiết hiển thị sau khi nộp bài."];
      if (exam.limitOneAttempt) {
        rulesLines.push("🔒 <b>Giới hạn 1 lượt thi / thí sinh</b> — không thể làm lại sau khi đã nộp bài.");
      }
      if (exam.antiCheat) {
        rulesLines.push(exam.maxViolations > 0
          ? `🛡️ <b>Chống chuyển tab đang bật:</b> Không rời khỏi màn hình thi hoặc sao chép đề. Hệ thống sẽ <b>tự động nộp bài ở lần vi phạm thứ ${exam.maxViolations}</b>.`
          : "🛡️ <b>Giám sát chuyển tab đang bật:</b> Mọi lần rời khỏi cửa sổ thi sẽ được ghi nhận vào bảng điểm.");
      }
      $("#stuRulesNotice").innerHTML = rulesLines.join("<br>");

      $("#stuIdLabel").textContent = exam.requireId ? "Mã học viên / Đơn vị / Lớp *" : "Mã học viên / Đơn vị / Lớp (tùy chọn)";
      $("#stuPinField").hidden = !exam.accessCode;

      await refreshStudentIntro();
    } catch (err) {
      console.error(err);
      $("#studentLoading").innerHTML = `<div class="empty-state">❌ Lỗi tải đề thi: ${esc(err.message)}</div>`;
    }
  }

  function buildSubmissionPayload(runner) {
    let correct = 0;
    const byLevel = { easy: [0, 0], medium: [0, 0], hard: [0, 0] };
    const detail = runner.questions.map((q, i) => {
      const pickedShuffled = runner.answers[i];
      const pickedOrig = pickedShuffled !== null && Array.isArray(q.origOptMap)
        ? q.origOptMap[pickedShuffled]
        : pickedShuffled;
      const isOk = pickedShuffled === q.answer;
      const lv = byLevel[q.level] ? q.level : "medium";
      byLevel[lv][1] += 1;
      if (isOk) {
        correct += 1;
        byLevel[lv][0] += 1;
      }
      return {
        qId: q.id || `q${i + 1}`,
        pickedOrig,
        correctOrig: typeof q.origAnswer === "number" ? q.origAnswer : q.answer,
        ok: isOk
      };
    });

    const total = runner.questions.length;
    const pct = Math.round((correct / total) * 100);
    const score10 = Number(((correct / total) * 10).toFixed(1));
    const stuName = runner.studentInfo?.name || "Thí sinh";
    const stuId = runner.studentInfo?.studentId || "";

    return {
      name: stuName,
      studentId: stuId,
      deviceId: getDeviceId(),
      candidateKey: makeCandidateKey(stuName, stuId),
      correct,
      total,
      score10,
      pct,
      violations: Number(runner.violations || 0),
      autoSubmittedByCheat: !!runner.autoSubmittedByCheat,
      violationLogs: Array.isArray(runner.violationLogs) ? runner.violationLogs : [],
      elapsedSec: runner.elapsedSec || 1,
      submittedAt: new Date().toISOString(),
      byLevel,
      detail
    };
  }

  async function submitStudentResult(runner) {
    const c = core();
    const payload = buildSubmissionPayload(runner);
    runner.lastSubmissionPayload = payload;
    // Lock locally immediately if limitOneAttempt is active
    if (runner.onlineExam && runner.onlineExam.limitOneAttempt) {
      setLocalDoneRecord(runner.onlineExam.id, {
        name: payload.name,
        studentId: payload.studentId,
        score10: payload.score10,
        correct: payload.correct,
        total: payload.total,
        submittedAt: payload.submittedAt
      });
    }
    await pushSubmissionPayload(runner, payload);
    c.renderQuizResult();
  }

  async function retryStudentSubmit(runner) {
    const c = core();
    if (!runner || !runner.lastSubmissionPayload) return;
    runner.submitStatus = "sending";
    c.renderQuizResult();
    await pushSubmissionPayload(runner, runner.lastSubmissionPayload);
    c.renderQuizResult();
  }

  async function pushSubmissionPayload(runner, payload) {
    const examId = runner.onlineExam && runner.onlineExam.id;
    const dbUrl = onlineState.studentDbUrl || getEffectiveDbUrlForStudent();
    try {
      await fbRequest(dbUrl, `submissions/${examId}`, "POST", payload);
      runner.submitStatus = "sent";
      runner.submitError = "";
    } catch (err) {
      console.error(err);
      runner.submitStatus = "error";
      runner.submitError = err.message;
    }
  }

  window.PDFQuizOnline = {
    init,
    onView(viewName) {
      if (viewName === "bank") renderBankView();
      if (viewName === "scores") renderScoresView();
    },
    submitStudentResult,
    retryStudentSubmit,
    refreshStudentIntro
  };
})();
