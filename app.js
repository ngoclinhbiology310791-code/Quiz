(() => {
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => [...document.querySelectorAll(sel)];
  const STORAGE_KEYS = {
    LIB: "pdfquiz_library_v1",
    SETTINGS: "pdfquiz_settings_v1",
    PRESETS: "pdfquiz_presets_v1",
    THEME: "pdfquiz_theme_v1",
    DRAFT: "pdfquiz_draft_v1"
  };

  const DEFAULT_PRESETS = [
    {
      id: "preset_med",
      name: "Y khoa · Ca lâm sàng chuẩn",
      domain: "medical",
      lang: "Tiếng Việt",
      count: 10,
      options: 4,
      bloom: "applied",
      strictSource: true,
      noLayoutRef: true,
      citePage: true,
      goodDistractors: true,
      explainDetail: true,
      caseBased: true,
      custom: "Ưu tiên hỏi về ngưỡng chẩn đoán, phân độ khuyến cáo, lựa chọn điều trị đầu tay, chống chỉ định và ca bệnh thực tế."
    },
    {
      id: "preset_edu",
      name: "Học thuật · Ma trận cân bằng",
      domain: "academic",
      lang: "Tiếng Việt",
      count: 15,
      options: 4,
      bloom: "balanced",
      strictSource: true,
      noLayoutRef: true,
      citePage: true,
      goodDistractors: true,
      explainDetail: true,
      caseBased: false,
      custom: "Phân bố đều các chương trong tài liệu; mỗi câu kiểm tra 1 ý trọng tâm rõ ràng."
    },
    {
      id: "preset_hard",
      name: "Phân loại cao · Bẫy nhiễu sâu",
      domain: "general",
      lang: "Tiếng Việt",
      count: 10,
      options: 4,
      bloom: "hard",
      strictSource: true,
      noLayoutRef: true,
      citePage: true,
      goodDistractors: true,
      explainDetail: true,
      caseBased: true,
      custom: "Tập trung vào ngoại lệ, so sánh phân biệt khái niệm dễ nhầm lẫn và tình huống suy luận nhiều bước."
    }
  ];

  // App state
  const state = {
    files: [],          // [{ name, size, arrayBuffer, pdfDoc, numPages }]
    currentQuiz: null,  // { id, title, domain, createdAt, specSummary, questions: [...] }
    library: loadJson(STORAGE_KEYS.LIB, []),
    settings: loadJson(STORAGE_KEYS.SETTINGS, { apiKey: "", model: "gemini-3.5-flash-lite", customModel: "" }),
    presets: loadJson(STORAGE_KEYS.PRESETS, DEFAULT_PRESETS),
    runner: null,       // active exam/practice session
    genJob: null,       // resumable batch generation state
    cancelGen: false
  };

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
      return fallback;
    }
  }
  function saveJson(key, val) {
    localStorage.setItem(key, JSON.stringify(val));
  }
  function esc(str) {
    return String(str ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  }
  function uid(prefix = "id") {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }
  let toastTimer = null;
  function toast(msg, ms = 2800) {
    const el = $("#toast");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, ms);
  }

  // ==================== INIT ====================
  function init() {
    initTheme();
    initPdfJs();
    bindNav();
    bindCreateEvents();
    bindEditorEvents();
    bindQuizEvents();
    bindLibraryEvents();
    bindSettingsEvents();
    if (["gemini-2.5-flash", "gemini-2.0-flash", "gemini-1.5-flash"].includes(state.settings.model)) {
      state.settings.model = "gemini-3.5-flash-lite";
      saveJson(STORAGE_KEYS.SETTINGS, state.settings);
    }
    renderPresets();
    renderApiNotice();
    const draft = loadJson(STORAGE_KEYS.DRAFT, null);
    if (draft && Array.isArray(draft.questions) && draft.questions.length) {
      state.currentQuiz = draft;
    }
    renderLibrary();
    updateBadges();
  }

  function initPdfJs() {
    const trySetWorker = () => {
      if (window.pdfjsLib && window.pdfjsLib.GlobalWorkerOptions) {
        window.pdfjsLib.GlobalWorkerOptions.workerSrc =
          "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
      }
    };
    trySetWorker();
    window.addEventListener("load", trySetWorker);
  }

  function initTheme() {
    const saved = localStorage.getItem(STORAGE_KEYS.THEME);
    if (saved === "light") document.body.classList.add("light");
    $("#btnTheme").textContent = document.body.classList.contains("light") ? "☀️" : "🌙";
    $("#btnTheme").addEventListener("click", () => {
      document.body.classList.toggle("light");
      const isLight = document.body.classList.contains("light");
      localStorage.setItem(STORAGE_KEYS.THEME, isLight ? "light" : "dark");
      $("#btnTheme").textContent = isLight ? "☀️" : "🌙";
    });
  }

  function bindNav() {
    $$(".nav-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });
  }

  function switchView(viewName) {
    $$(".nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.view === viewName));
    $$(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${viewName}`));
    if (viewName === "editor") renderEditor();
    if (viewName === "quiz") renderQuizSetup();
    if (viewName === "library") renderLibrary();
    if (window.PDFQuizOnline && typeof window.PDFQuizOnline.onView === "function") {
      window.PDFQuizOnline.onView(viewName);
    }
  }

  function updateBadges() {
    $("#badgeCount").textContent = state.currentQuiz ? state.currentQuiz.questions.length : 0;
    $("#badgeLib").textContent = state.library.length;
  }

  // ==================== VIEW 1: PDF EXTRACTION & SPEC ====================
  function bindCreateEvents() {
    const dz = $("#dropZone");
    const inp = $("#pdfInput");
    dz.addEventListener("click", () => inp.click());
    dz.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); inp.click(); } });
    dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("dragover"); });
    dz.addEventListener("dragleave", () => dz.classList.remove("dragover"));
    dz.addEventListener("drop", (e) => {
      e.preventDefault();
      dz.classList.remove("dragover");
      handleFiles(e.dataTransfer.files);
    });
    inp.addEventListener("change", () => {
      handleFiles(inp.files);
      inp.value = "";
    });

    $("#btnExtract").addEventListener("click", () => extractAllLoadedFiles());
    $("#sourceText").addEventListener("input", updateTextStats);
    $("#btnClearSource").addEventListener("click", () => {
      state.files = [];
      $("#sourceText").value = "";
      $("#fileList").innerHTML = "";
      $("#pdfStatus").textContent = "Chưa nạp file";
      $("#btnExtract").disabled = true;
      updateTextStats();
      toast("Đã xóa tài liệu nguồn");
    });

    $("#btnLoadSample").addEventListener("click", loadSampleQuiz);

    // Presets
    $("#presetSelect").addEventListener("change", (e) => {
      const p = state.presets.find((x) => x.id === e.target.value);
      if (p) applyPreset(p);
    });
    $("#btnSavePreset").addEventListener("click", () => {
      const name = prompt("Đặt tên cho mẫu chuẩn đề này:", "Mẫu chuẩn đề của tôi");
      if (!name || !name.trim()) return;
      const spec = getSpec();
      const preset = { id: uid("preset"), name: name.trim(), ...spec };
      state.presets.push(preset);
      saveJson(STORAGE_KEYS.PRESETS, state.presets);
      renderPresets(preset.id);
      toast("Đã lưu mẫu chuẩn đề mới!");
    });

    // Mode tabs
    $$(".mode-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        $$(".mode-btn").forEach((b) => b.classList.toggle("active", b === btn));
        $$(".mode-panel").forEach((p) => p.classList.toggle("active", p.id === `mode-${btn.dataset.mode}`));
      });
    });

    // Actions
    $("#btnGenApi").addEventListener("click", () => generateWithGeminiApi(false));
    $("#btnCopyPromptOnly").addEventListener("click", () => copyPrompt(true));
    $("#btnCopyPromptNoText").addEventListener("click", () => copyPrompt(false));
    $("#btnImportPastedJson").addEventListener("click", importFromPastedJson);
    $("#btnParseOffline").addEventListener("click", parseOfflineMcq);
  }

  async function handleFiles(fileList) {
    const arr = [...fileList];
    if (!arr.length) return;
    $("#pdfStatus").textContent = "Đang đọc file...";
    for (const file of arr) {
      const ext = file.name.toLowerCase().split(".").pop();
      if (ext === "pdf") {
        if (!window.pdfjsLib) {
          toast("PDF.js chưa tải xong, hãy kiểm tra kết nối mạng lần đầu hoặc thử lại.");
          return;
        }
        try {
          const buf = await file.arrayBuffer();
          const pdfDoc = await window.pdfjsLib.getDocument({ data: buf.slice(0) }).promise;
          state.files.push({ name: file.name, size: file.size, type: "pdf", arrayBuffer: buf, pdfDoc, numPages: pdfDoc.numPages });
        } catch (err) {
          console.error(err);
          toast(`Không đọc được file PDF: ${file.name}`);
        }
      } else if (ext === "txt" || ext === "md") {
        const text = await file.text();
        state.files.push({ name: file.name, size: file.size, type: "text", text, numPages: 1 });
      } else {
        toast(`Bỏ qua định dạng chưa hỗ trợ: ${file.name}`);
      }
    }
    if (!$("#quizTitle").value.trim() && state.files.length) {
      $("#quizTitle").value = "Trắc nghiệm · " + state.files[0].name.replace(/\.[^.]+$/, "");
    }
    renderFileList();
    await extractAllLoadedFiles();
  }

  function renderFileList() {
    const el = $("#fileList");
    if (!state.files.length) {
      el.innerHTML = "";
      $("#btnExtract").disabled = true;
      $("#pdfStatus").textContent = "Chưa nạp file";
      return;
    }
    $("#btnExtract").disabled = false;
    const totalPages = state.files.reduce((s, f) => s + (f.numPages || 1), 0);
    $("#pdfStatus").textContent = `${state.files.length} file · ${totalPages} trang`;
    el.innerHTML = state.files.map((f, idx) => `
      <div class="file-chip">
        <span>📎 <b>${esc(f.name)}</b> (${f.numPages} trang · ${(f.size / 1024).toFixed(0)} KB)</span>
        <button class="btn-ghost sm" data-rmfile="${idx}">✕</button>
      </div>
    `).join("");
    el.querySelectorAll("[data-rmfile]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.files.splice(Number(btn.dataset.rmfile), 1);
        renderFileList();
        if (state.files.length) extractAllLoadedFiles();
        else { $("#sourceText").value = ""; updateTextStats(); }
      });
    });
  }

  async function extractAllLoadedFiles() {
    if (!state.files.length) return;
    const pFrom = Math.max(1, parseInt($("#pageFrom").value, 10) || 1);
    const pToVal = parseInt($("#pageTo").value, 10);
    const chunks = [];
    let extractedPages = 0;

    $("#pdfStatus").textContent = "Đang trích xuất văn bản...";
    for (const f of state.files) {
      if (f.type === "text") {
        chunks.push(`=== TÀI LIỆU: ${f.name} ===\n${f.text}`);
        extractedPages += 1;
        continue;
      }
      const start = Math.min(pFrom, f.numPages);
      const end = pToVal ? Math.min(pToVal, f.numPages) : f.numPages;
      chunks.push(`=== TÀI LIỆU PDF: ${f.name} (Trang ${start}–${end}/${f.numPages}) ===`);
      for (let p = start; p <= end; p++) {
        const page = await f.pdfDoc.getPage(p);
        const content = await page.getTextContent();
        const pageText = content.items.map((it) => it.str + (it.hasEOL ? "\n" : " ")).join("").replace(/[ \t]+/g, " ").trim();
        chunks.push(`[Trang ${p}]\n${pageText}`);
        extractedPages += 1;
      }
    }
    const merged = chunks.join("\n\n").trim();
    $("#sourceText").value = merged;
    updateTextStats(extractedPages);
    $("#pdfStatus").textContent = `Đã trích ${extractedPages} trang`;
    if (merged.replace(/\[Trang \d+\]|===.*===/g, "").trim().length < 60) {
      toast("PDF có thể là bản ảnh scan (ít chữ). Hãy bật chế độ 'Gửi thẳng file PDF gốc' khi dùng API!");
    } else {
      toast(`Đã trích xuất xong ${extractedPages} trang tài liệu.`);
    }
  }

  function updateTextStats(pageCountOverride) {
    const txt = $("#sourceText").value || "";
    const words = txt.trim() ? txt.trim().split(/\s+/).length : 0;
    const pages = typeof pageCountOverride === "number"
      ? pageCountOverride
      : (txt.match(/\[Trang \d+\]/g) || []).length || (txt.trim() ? 1 : 0);
    $("#textStats").innerHTML = `
      <span>Số trang: <b>${pages}</b></span>
      <span>Số từ: <b>${words.toLocaleString("vi-VN")}</b></span>
      <span>Ký tự: <b>${txt.length.toLocaleString("vi-VN")}</b></span>
    `;
  }

  function getSpec() {
    return {
      domain: $("#specDomain").value,
      lang: $("#specLang").value,
      sourceOrg: ($("#specSourceOrg") ? $("#specSourceOrg").value : "").trim(),
      count: Math.min(50, Math.max(1, parseInt($("#specCount").value, 10) || 10)),
      options: parseInt($("#specOptions").value, 10) || 4,
      bloom: $("#specBloom").value,
      strictSource: $("#ruleStrictSource").checked,
      noLayoutRef: $("#ruleNoLayoutRef") ? $("#ruleNoLayoutRef").checked : true,
      citePage: $("#ruleCitePage").checked,
      goodDistractors: $("#ruleGoodDistractors").checked,
      explainDetail: $("#ruleExplainDetail").checked,
      caseBased: $("#ruleCaseBased").checked,
      custom: $("#specCustom").value.trim()
    };
  }

  function applyPreset(p) {
    $("#specDomain").value = p.domain || "general";
    $("#specLang").value = p.lang || "Tiếng Việt";
    if ($("#specSourceOrg") && typeof p.sourceOrg === "string") $("#specSourceOrg").value = p.sourceOrg;
    $("#specCount").value = p.count || 10;
    $("#specOptions").value = String(p.options || 4);
    $("#specBloom").value = p.bloom || "balanced";
    $("#ruleStrictSource").checked = p.strictSource !== false;
    if ($("#ruleNoLayoutRef")) $("#ruleNoLayoutRef").checked = p.noLayoutRef !== false;
    $("#ruleCitePage").checked = p.citePage !== false;
    $("#ruleGoodDistractors").checked = p.goodDistractors !== false;
    $("#ruleExplainDetail").checked = p.explainDetail !== false;
    $("#ruleCaseBased").checked = !!p.caseBased;
    $("#specCustom").value = p.custom || "";
    toast(`Đã áp dụng mẫu: ${p.name}`);
  }

  function renderPresets(selectedId = "") {
    const sel = $("#presetSelect");
    sel.innerHTML = `<option value="">-- Chọn mẫu chuẩn đề --</option>` +
      state.presets.map((p) => `<option value="${esc(p.id)}" ${p.id === selectedId ? "selected" : ""}>${esc(p.name)}</option>`).join("");
  }

  function buildPrompt(includeSourceText = true, overrideCount = null, overrideText = null, batchNote = "") {
    const spec = getSpec();
    const title = $("#quizTitle").value.trim() || "Bộ đề trắc nghiệm từ PDF";
    const domainMap = {
      medical: "Y khoa / Lâm sàng (ưu tiên kiến thức chuẩn khuyến cáo, chẩn đoán, chỉ định/chống chỉ định, xử trí lâm sàng)",
      academic: "Học thuật / Đại học (chính xác thuật ngữ, bản chất cơ chế, so sánh phân tích)",
      highschool: "Ôn thi THPT / Phổ thông (rõ ràng, bám chuẩn kiến thức cơ bản và vận dụng)",
      legal: "Luật / Hành chính / Quy chuẩn (chú trọng điều khoản, điều kiện áp dụng, ngoại lệ)",
      language: "Ngoại ngữ / Đọc hiểu (từ vựng ngữ cảnh, cấu trúc, suy luận ý chính)",
      general: "Tổng quát"
    };
    const bloomMap = {
      balanced: "30% mức Nhớ/Hiểu (easy), 40% mức Vận dụng (medium), 30% mức Phân tích/Đánh giá (hard)",
      basic: "70% mức Nhớ/Hiểu (easy), 30% mức Vận dụng (medium)",
      applied: "20% mức Hiểu (easy), 50% mức Vận dụng tình huống (medium), 30% mức Phân tích (hard)",
      hard: "20% mức Vận dụng (medium), 80% mức Phân tích sâu & bẫy nhiễu cao (hard)"
    };
    const rules = [];
    if (spec.strictSource) rules.push("TUYỆT ĐỐI chỉ sử dụng kiến thức có trong tài liệu được cung cấp; không bịa đặt số liệu hoặc kiến thức ngoài tài liệu.");
    if (spec.noLayoutRef) {
      const orgHint = spec.sourceOrg
        ? `hãy dẫn tên nguồn chuẩn là "${spec.sourceOrg}" (VD: "Theo ${spec.sourceOrg}, ...")`
        : `CHỈ nêu tên chính thức của Hội / Tổ chức / Khuyến cáo / Sách / Văn bản được nhắc trong tài liệu (VD: "Theo khuyến cáo ESC 2024...", "Theo hướng dẫn của Bộ Y tế...", "Theo giáo trình...")`;
      rules.push(`VĂN PHONG CÂU HỎI CHUYÊN NGHIỆP (BẮT BUỘC): Thân câu hỏi (trường stem) phải đứng độc lập như đề thi chính thức. TUYỆT ĐỐI KHÔNG nhắc vị trí cục bộ hay bố cục tài liệu trong thân câu hỏi — CẤM viết các cụm như "Theo Bảng 5", "Theo Bảng 6", "Theo Hình 2", "Theo Mục 4.1", "Theo trang 12", "Theo tài liệu trên", "Theo đoạn văn". Khi cần nêu căn cứ trong câu hỏi, ${orgHint}.`);
    }
    if (spec.citePage) rules.push("BẮT BUỘC ghi vị trí tra cứu chi tiết (tên Hội/tài liệu kèm số trang [Trang X], bảng hoặc mục liên quan) vào RIÊNG trường source_ref để hiển thị sau khi thi — KHÔNG đưa số trang/số bảng vào thân câu hỏi.");
    if (spec.goodDistractors) rules.push("Các phương án nhiễu phải hợp lý về mặt học thuật, có độ dài và cấu trúc ngữ pháp tương đương đáp án đúng; TUYỆT ĐỐI KHÔNG dùng 'Tất cả đều đúng', 'Tất cả đều sai', hoặc 'Cả A và B'.");
    if (spec.explainDetail) rules.push("Trường explanation giải thích súc tích vì sao đáp án đúng và chỉ ra điểm sai của phương án nhiễu dễ nhầm nhất (có thể nhắc rõ căn cứ của Hội/tài liệu).");
    if (spec.caseBased) rules.push("Ưu tiên xây dựng thân câu hỏi dạng tình huống thực tế / ca lâm sàng ngắn yêu cầu vận dụng kiến thức trong tài liệu.");
    if (spec.custom) rules.push("Yêu cầu bổ sung của người ra đề: " + spec.custom);

    const optHint = spec.options === 2
      ? "Mỗi câu có đúng 2 phương án: [\"Đúng\", \"Sai\"]."
      : `Mỗi câu có đúng ${spec.options} phương án trong mảng options (không ghi sẵn chữ cái A., B., C., D. ở đầu mỗi phương án).`;

    let prompt = `Bạn là chuyên gia khảo thí và biên soạn câu hỏi trắc nghiệm chuẩn khoa học.
Hãy biên soạn một bộ đề trắc nghiệm dựa trên tài liệu được cung cấp với các quy chuẩn sau:
- Tiêu đề bộ đề: ${title}
- Nguồn chuẩn trích dẫn trong câu hỏi: ${spec.sourceOrg || "Tự nhận diện tên chính thức của Hội / Tổ chức / Khuyến cáo / Sách từ tài liệu"}
- Lĩnh vực: ${domainMap[spec.domain] || domainMap.general}
- Ngôn ngữ: ${spec.lang}
- Số lượng câu hỏi: ĐÚNG ${overrideCount || spec.count} câu.${batchNote ? "\n- Ghi chú phạm vi đợt: " + batchNote : ""}
- Cấu trúc phương án: ${optHint}
- Phân bổ mức độ tư duy: ${bloomMap[spec.bloom]}.
- Quy chuẩn bắt buộc:
${rules.map((r, i) => `  ${i + 1}. ${r}`).join("\n")}

YÊU CẦU ĐỊNH DẠNG ĐẦU RA:
Chỉ trả về duy nhất một khối JSON hợp lệ (không thêm lời bình bên ngoài), theo đúng lược đồ sau:
{
  "title": "${title}",
  "questions": [
    {
      "level": "easy | medium | hard",
      "stem": "Nội dung câu hỏi độc lập, chuyên nghiệp (chỉ nêu tên Hội/Tổ chức/Sách nếu cần, KHÔNG ghi số bảng/hình/mục/trang)",
      "options": ["Phương án 1", "Phương án 2", "Phương án 3", "Phương án 4"],
      "answer": 0,
      "explanation": "Giải thích chi tiết dựa theo tài liệu",
      "source_ref": "Trang X · Mục/Đoạn liên quan"
    }
  ]
}
(Lưu ý: "answer" là chỉ số mảng bắt đầu từ 0: 0=A, 1=B, 2=C, 3=D...)`;

    if (includeSourceText) {
      const txt = overrideText !== null ? overrideText.trim() : $("#sourceText").value.trim();
      prompt += `\n\n--- BẮT ĐẦU TÀI LIỆU NGUỒN ---\n${txt}\n--- KẾT THÚC TÀI LIỆU NGUỒN ---`;
    }
    return prompt;
  }

  async function copyPrompt(includeText) {
    if (includeText && !$("#sourceText").value.trim()) {
      toast("Chưa có văn bản nguồn. Hãy nạp PDF hoặc dán nội dung trước.");
      return;
    }
    const text = buildPrompt(includeText);
    try {
      await navigator.clipboard.writeText(text);
      toast(includeText ? "Đã copy Prompt + nội dung PDF! Dán sang Gemini/ChatGPT ngay." : "Đã copy Prompt chuẩn! Đính kèm file PDF rồi dán prompt này.");
    } catch (_) {
      $("#jsonPasteInput").value = text;
      toast("Trình duyệt chặn clipboard — Prompt đã được đặt vào ô văn bản để bạn Ctrl+C.");
    }
  }

  function salvageTruncatedQuestions(raw) {
    // Recover complete question objects even if AI output was truncated mid-JSON
    const s = String(raw || "");
    const qKeyIdx = s.search(/"questions"\s*:\s*\[/i);
    const startIdx = qKeyIdx !== -1 ? s.indexOf("[", qKeyIdx) : s.indexOf("[");
    if (startIdx === -1) return null;
    const recovered = [];
    let depth = 0;
    let inStr = false;
    let escaped = false;
    let objStart = -1;
    for (let i = startIdx + 1; i < s.length; i++) {
      const ch = s[i];
      if (inStr) {
        if (escaped) { escaped = false; continue; }
        if (ch === "\\") { escaped = true; continue; }
        if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') { inStr = true; continue; }
      if (ch === "{") {
        if (depth === 0) objStart = i;
        depth += 1;
      } else if (ch === "}") {
        depth -= 1;
        if (depth === 0 && objStart !== -1) {
          const piece = s.slice(objStart, i + 1);
          try {
            const obj = JSON.parse(piece);
            if (obj && (obj.stem || obj.question) && Array.isArray(obj.options) && obj.options.length >= 2) {
              recovered.push(obj);
            }
          } catch (_) {
            // skip malformed piece
          }
          objStart = -1;
        }
      }
    }
    return recovered.length ? { questions: recovered } : null;
  }

  function extractJsonBlock(raw) {
    let s = String(raw || "").trim();
    const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) s = fenced[1].trim();
    const firstBrace = s.indexOf("{");
    const firstBracket = s.indexOf("[");
    let start = -1;
    let end = -1;
    if (firstBrace !== -1 && (firstBracket === -1 || firstBrace < firstBracket)) {
      start = firstBrace;
      end = s.lastIndexOf("}");
    } else if (firstBracket !== -1) {
      start = firstBracket;
      end = s.lastIndexOf("]");
    }
    const candidate = (start !== -1 && end > start) ? s.slice(start, end + 1) : s;
    try {
      return JSON.parse(candidate);
    } catch (parseErr) {
      // Attempt salvage if truncated mid-response
      const salvaged = salvageTruncatedQuestions(s);
      if (salvaged) return salvaged;
      throw parseErr;
    }
  }

  function normalizeQuizData(parsed, fallbackTitle) {
    const rawQs = Array.isArray(parsed) ? parsed : (parsed.questions || parsed.items || []);
    if (!Array.isArray(rawQs) || !rawQs.length) {
      throw new Error("Không tìm thấy danh sách câu hỏi hợp lệ trong JSON.");
    }
    const questions = rawQs.map((q, idx) => {
      const opts = Array.isArray(q.options) ? q.options.map((o) => String(o).replace(/^[A-E][\.\)\:]\s*/i, "").trim()) : [];
      if (opts.length < 2) throw new Error(`Câu ${idx + 1} có ít hơn 2 phương án.`);
      let ans = Number(q.answer);
      if (Number.isNaN(ans)) {
        const letter = String(q.answer || "A").trim().toUpperCase();
        ans = Math.max(0, "ABCDE".indexOf(letter[0]));
      }
      ans = Math.max(0, Math.min(opts.length - 1, ans));
      const lv = ["easy", "medium", "hard"].includes(q.level) ? q.level : "medium";
      return {
        id: q.id || uid("q"),
        level: lv,
        stem: String(q.stem || q.question || "").trim(),
        options: opts,
        answer: ans,
        explanation: String(q.explanation || "").trim(),
        source_ref: String(q.source_ref || q.source || "").trim()
      };
    }).filter((q) => q.stem);

    if (!questions.length) throw new Error("Các câu hỏi đều trống nội dung.");
    const spec = getSpec();
    return {
      id: (parsed && parsed.id) || uid("quiz"),
      title: (parsed && parsed.title) || fallbackTitle || "Bộ đề trắc nghiệm mới",
      domain: (parsed && parsed.domain) || spec.domain,
      createdAt: (parsed && parsed.createdAt) || new Date().toISOString(),
      specSummary: (parsed && parsed.specSummary) || `${questions.length} câu · ${spec.options} phương án · ${spec.bloom}`,
      questions
    };
  }

  function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  function splitSourceByPages(fullText, numBatches) {
    if (numBatches <= 1) return [fullText];
    const pageParts = fullText.split(/(?=\[Trang \d+\])/g).map((s) => s.trim()).filter(Boolean);
    if (pageParts.length >= numBatches) {
      const chunks = [];
      const per = Math.ceil(pageParts.length / numBatches);
      for (let i = 0; i < numBatches; i++) {
        const slice = pageParts.slice(i * per, (i + 1) * per);
        if (slice.length) chunks.push(slice.join("\n\n"));
      }
      return chunks;
    }
    const chunks = [];
    const perChar = Math.ceil(fullText.length / numBatches);
    for (let i = 0; i < numBatches; i++) {
      const slice = fullText.slice(i * perChar, (i + 1) * perChar).trim();
      if (slice) chunks.push(slice);
    }
    return chunks;
  }

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  async function waitWithCountdown(totalSec, messagePrefix, pct) {
    for (let sec = totalSec; sec > 0; sec--) {
      if (state.cancelGen) return false;
      renderGenProgress(`${messagePrefix} (${sec}s)...`, pct, true);
      await sleep(1000);
    }
    return !state.cancelGen;
  }

  function renderGenProgress(htmlMsg, pct = 0, showStop = false, extraHtml = "") {
    const prog = $("#genProgress");
    prog.hidden = false;
    const clamped = Math.max(0, Math.min(100, Math.round(pct)));
    prog.innerHTML = `
      <div>${htmlMsg}</div>
      <div class="prog-bar-wrap"><div class="prog-bar-fill" style="width:${clamped}%"></div></div>
      <div class="row-between wrap" style="margin-top:6px">
        <span class="small-muted">Tiến độ: <b>${clamped}%</b></span>
        <div class="row-gap wrap">
          ${showStop ? `<button type="button" id="btnStopGen" class="btn-ghost sm">⏹ Dừng (giữ câu đã tạo)</button>` : ""}
          ${extraHtml}
        </div>
      </div>
    `;
    const stopBtn = $("#btnStopGen");
    if (stopBtn) {
      stopBtn.addEventListener("click", () => {
        state.cancelGen = true;
        stopBtn.disabled = true;
        stopBtn.textContent = "⏳ Đang dừng...";
      });
    }
  }

  function parseRetryDelaySec(errMsg, attempt) {
    const m = String(errMsg || "").match(/retry(?:\s+in)?\s+(\d+(?:\.\d+)?)\s*s/i);
    if (m) return Math.min(65, Math.max(8, Math.ceil(Number(m[1])) + 2));
    return [15, 30, 50][Math.min(attempt, 2)];
  }

  async function callGeminiOnce(model, apiKey, parts) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 95000);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ role: "user", parts }],
          generationConfig: {
            temperature: 0.35,
            maxOutputTokens: 16384,
            responseMimeType: "application/json"
          }
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = data?.error?.message || `Lỗi API (${res.status})`;
        const err = new Error(msg);
        err.status = res.status;
        throw err;
      }
      const outText = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
      if (!outText) throw new Error("API không trả về nội dung.");
      return extractJsonBlock(outText);
    } catch (err) {
      if (err.name === "AbortError") {
        const tErr = new Error("Hết thời gian chờ phản hồi từ API (95 giây).");
        tErr.status = 504;
        throw tErr;
      }
      throw err;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  function persistIncrementalQuiz(job) {
    if (!job.allQuestions.length) return;
    state.currentQuiz = {
      id: job.quizId,
      title: job.title || "Bộ đề trắc nghiệm từ PDF",
      domain: job.spec.domain,
      createdAt: job.createdAt,
      specSummary: `${job.allQuestions.length} câu · ${job.spec.options} phương án · ${job.model}`,
      questions: [...job.allQuestions]
    };
    saveJson(STORAGE_KEYS.DRAFT, state.currentQuiz);
    updateBadges();
  }

  async function generateWithGeminiApi(resumeMode = false) {
    const apiKey = (state.settings.apiKey || "").trim();
    if (!apiKey) {
      toast("Chưa có Gemini API Key. Hãy nhập trong mục ⚙️ Cài đặt hoặc chuyển sang tab 'Không cần API'.");
      openSettings();
      return;
    }

    let job;
    if (resumeMode && state.genJob) {
      job = state.genJob;
      job.apiKey = apiKey;
      job.model = state.settings.model === "custom"
        ? (state.settings.customModel || "gemini-3.5-flash-lite").trim()
        : (state.settings.model || "gemini-3.5-flash-lite");
    } else {
      const useRawPdf = $("#sendRawPdf").checked;
      const autoBatch = $("#optAutoBatch") ? $("#optAutoBatch").checked : true;
      const pdfFiles = state.files.filter((f) => f.type === "pdf");
      const srcText = $("#sourceText").value.trim();

      if (useRawPdf && !pdfFiles.length) {
        toast("Bạn đã bật gửi PDF gốc nhưng chưa nạp file PDF nào.");
        return;
      }
      if (!useRawPdf && !srcText) {
        toast("Chưa có nội dung tài liệu nguồn. Hãy nạp file PDF hoặc dán văn bản.");
        return;
      }

      const model = state.settings.model === "custom"
        ? (state.settings.customModel || "gemini-3.5-flash-lite").trim()
        : (state.settings.model || "gemini-3.5-flash-lite");

      const spec = getSpec();
      // Safer smaller batches (8 questions/batch & <= 60k chars/batch) to avoid TPM/output truncation
      const maxPerBatch = 8;
      const maxCharsPerBatch = 60000;
      const needBatch = autoBatch && (spec.count > maxPerBatch || (!useRawPdf && srcText.length > maxCharsPerBatch));
      let numBatches = needBatch
        ? Math.max(Math.ceil(spec.count / maxPerBatch), (!useRawPdf ? Math.ceil(srcText.length / maxCharsPerBatch) : 1))
        : 1;
      numBatches = Math.min(numBatches, spec.count, 12);

      const textChunks = useRawPdf ? [] : splitSourceByPages(srcText, numBatches);
      if (!useRawPdf) numBatches = textChunks.length;

      const counts = [];
      const base = Math.floor(spec.count / numBatches);
      const rem = spec.count % numBatches;
      for (let i = 0; i < numBatches; i++) counts.push(base + (i < rem ? 1 : 0));

      let pdfB64 = null;
      if (useRawPdf) {
        const firstPdf = pdfFiles[0];
        if (firstPdf.size > 15 * 1024 * 1024) {
          toast("File PDF lớn hơn 15 MB — hãy tắt chế độ gửi PDF gốc để dùng văn bản trích xuất.", 4500);
          return;
        }
        pdfB64 = arrayBufferToBase64(firstPdf.arrayBuffer);
      }

      job = {
        quizId: uid("quiz"),
        title: $("#quizTitle").value.trim(),
        createdAt: new Date().toISOString(),
        spec,
        model,
        apiKey,
        useRawPdf,
        pdfB64,
        textChunks,
        counts,
        numBatches,
        nextBatch: 0,
        allQuestions: [],
        seenStems: new Set()
      };
      state.genJob = job;
    }

    state.cancelGen = false;
    $("#btnGenApi").disabled = true;

    try {
      for (let b = job.nextBatch; b < job.numBatches; b++) {
        if (state.cancelGen) break;
        const batchCount = job.counts[b];
        if (batchCount <= 0) { job.nextBatch = b + 1; continue; }

        const chunkTxt = job.useRawPdf ? "" : (job.textChunks[b] || "");
        const firstPageMatch = chunkTxt.match(/\[Trang (\d+)\]/);
        const allPageMatches = chunkTxt.match(/\[Trang \d+\]/g);
        const lastPageMatch = allPageMatches ? allPageMatches[allPageMatches.length - 1].match(/\d+/) : null;
        const pageRangeLabel = firstPageMatch && lastPageMatch
          ? `Trang ${firstPageMatch[1]}–${lastPageMatch[0]}`
          : `Phần ${b + 1}/${job.numBatches}`;

        const pctStart = Math.round((job.allQuestions.length / job.spec.count) * 100);
        renderGenProgress(
          job.numBatches > 1
            ? `⏳ Đang tạo đợt <b>${b + 1}/${job.numBatches}</b> (${batchCount} câu · ${pageRangeLabel}) bằng <code>${esc(job.model)}</code>... (đã lưu ${job.allQuestions.length}/${job.spec.count} câu)`
            : `⏳ Đang gửi yêu cầu tới <code>${esc(job.model)}</code> để biên soạn ${batchCount} câu hỏi chuẩn...`,
          pctStart,
          true
        );

        const batchNote = job.numBatches > 1
          ? `Đây là đợt ${b + 1}/${job.numBatches} (${pageRangeLabel}). Tập trung khai thác kiến thức trọng tâm trong phần này, câu hỏi độc lập và không trùng ý.`
          : "";

        const parts = [];
        if (job.useRawPdf) {
          parts.push({ inline_data: { mime_type: "application/pdf", data: job.pdfB64 } });
          parts.push({ text: buildPrompt(false, batchCount, null, batchNote) });
        } else {
          const safeChunk = chunkTxt.length > 75000 ? chunkTxt.slice(0, 75000) : chunkTxt;
          parts.push({ text: buildPrompt(true, batchCount, safeChunk, batchNote) });
        }

        // Up to 3 retries per batch for transient errors (429 / 5xx / timeout / JSON)
        let parsed = null;
        let lastErr = null;
        const maxRetries = 3;
        for (let attempt = 0; attempt <= maxRetries; attempt++) {
          if (state.cancelGen) break;
          try {
            parsed = await callGeminiOnce(job.model, job.apiKey, parts);
            lastErr = null;
            break;
          } catch (err) {
            lastErr = err;
            const isFatal = err.status === 400 || err.status === 401 || err.status === 403 || err.status === 404
              || /no longer available|invalid api key|not found|deprecated/i.test(err.message || "");
            if (isFatal || attempt === maxRetries) break;

            const waitSec = err.status === 429
              ? parseRetryDelaySec(err.message, attempt)
              : [4, 9, 16][attempt];
            const reason = err.status === 429
              ? "Chạm giới hạn tốc độ API (429)"
              : `Lỗi tạm thời (${err.status || "JSON/Mạng"})`;
            const okToContinue = await waitWithCountdown(
              waitSec,
              `⏳ ${reason} ở đợt ${b + 1}/${job.numBatches} — tự động thử lại lần ${attempt + 1}/${maxRetries} sau`,
              pctStart
            );
            if (!okToContinue) break;
          }
        }

        if (state.cancelGen) break;
        if (lastErr) throw lastErr;

        const norm = normalizeQuizData(parsed, job.title);
        if (!job.title && norm.title) job.title = norm.title;

        // Deduplicate by normalized stem prefix
        for (const q of norm.questions) {
          const key = q.stem.toLowerCase().replace(/\s+/g, " ").slice(0, 90);
          if (!job.seenStems.has(key)) {
            job.seenStems.add(key);
            job.allQuestions.push(q);
          }
        }

        job.nextBatch = b + 1;
        persistIncrementalQuiz(job);

        const pctNow = Math.round((job.allQuestions.length / job.spec.count) * 100);
        if (b < job.numBatches - 1) {
          const okPause = await waitWithCountdown(
            3,
            `✅ Đã lưu đợt ${b + 1}/${job.numBatches} (tổng ${job.allQuestions.length}/${job.spec.count} câu). Chờ nhịp API trước đợt kế tiếp`,
            pctNow
          );
          if (!okPause) break;
        }
      }

      // Check if user cancelled early
      if (state.cancelGen) {
        const remain = Math.max(0, job.spec.count - job.allQuestions.length);
        const pct = Math.round((job.allQuestions.length / job.spec.count) * 100);
        renderGenProgress(
          `⏹ <b>Đã tạm dừng.</b> Đã tự động giữ lại <b>${job.allQuestions.length}/${job.spec.count} câu</b> đã tạo thành công.`,
          pct,
          false,
          `${remain > 0 ? `<button type="button" id="btnResumeGen" class="btn-primary sm">▶ Tạo tiếp phần còn lại</button>` : ""}
           ${job.allQuestions.length ? `<button type="button" id="btnUsePartial" class="btn-secondary sm">✏️ Dùng ngay ${job.allQuestions.length} câu</button>` : ""}`
        );
        bindPartialButtons();
        return;
      }

      // Finished all batches!
      if (!job.allQuestions.length) throw new Error("Không tạo được câu hỏi nào.");
      persistIncrementalQuiz(job);
      state.genJob = null;
      renderGenProgress(
        `✅ <b>Hoàn tất!</b> Đã tạo thành công <b>${job.allQuestions.length} câu hỏi</b> (${job.numBatches} đợt) và lưu bản nháp tự động.`,
        100,
        false
      );
      toast(`Tạo xong ${job.allQuestions.length} câu hỏi!`);
      switchView("editor");
    } catch (err) {
      console.error(err);
      const isModelErr = /model|no longer available|not found|deprecated/i.test(err.message || "");
      const got = job.allQuestions.length;
      const pct = Math.round((got / job.spec.count) * 100);
      const extraBtns = [
        got > 0 ? `<button type="button" id="btnResumeGen" class="btn-primary sm">▶ Tạo tiếp từ đợt ${job.nextBatch + 1}/${job.numBatches}</button>` : "",
        got > 0 ? `<button type="button" id="btnUsePartial" class="btn-secondary sm">✏️ Dùng ngay ${got} câu đã tạo</button>` : "",
        isModelErr ? `<button type="button" id="btnQuickFixModel" class="btn-secondary sm">⚙️ Quét model mới</button>` : ""
      ].filter(Boolean).join("");

      renderGenProgress(
        `⚠️ <b>Dừng ở đợt ${job.nextBatch + 1}/${job.numBatches}:</b> ${esc(err.message)}`
        + (got > 0 ? `<br><span class="small-muted">✅ Đã bảo toàn <b>${got} câu</b> ở các đợt trước — bạn có thể bấm Tạo tiếp mà không phải làm lại từ đầu.</span>` : ""),
        pct,
        false,
        extraBtns
      );
      bindPartialButtons();
      toast(got > 0 ? `Đã giữ lại ${got} câu, bấm 'Tạo tiếp' để sinh phần còn thiếu.` : ("Không tạo được đề: " + err.message), 5000);
    } finally {
      $("#btnGenApi").disabled = false;
    }
  }

  function bindPartialButtons() {
    const rBtn = $("#btnResumeGen");
    if (rBtn) rBtn.addEventListener("click", () => generateWithGeminiApi(true));
    const uBtn = $("#btnUsePartial");
    if (uBtn) uBtn.addEventListener("click", () => switchView("editor"));
    const qBtn = $("#btnQuickFixModel");
    if (qBtn) qBtn.addEventListener("click", () => { openSettings(); fetchAvailableModels(); });
  }

  function importFromPastedJson() {
    const raw = $("#jsonPasteInput").value.trim();
    if (!raw) {
      toast("Hãy dán đoạn JSON vào ô trước khi nạp.");
      return;
    }
    try {
      const parsed = extractJsonBlock(raw);
      state.currentQuiz = normalizeQuizData(parsed, $("#quizTitle").value.trim());
      updateBadges();
      toast(`Đã nạp thành công ${state.currentQuiz.questions.length} câu hỏi!`);
      switchView("editor");
    } catch (err) {
      toast("JSON không hợp lệ: " + err.message, 4000);
    }
  }

  function parseOfflineMcq() {
    const text = $("#sourceText").value.trim();
    if (!text) {
      toast("Hãy nạp PDF hoặc dán nội dung đề trắc nghiệm có sẵn trước.");
      return;
    }
    // Split by Câu 1 / Question 1 / 1.
    const normalized = text.replace(/\r\n/g, "\n").replace(/\[Trang \d+\]/g, "\n");
    const blocks = normalized.split(/\n(?=(?:Câu|Bài|Question)\s*\d+[\.\:\)]|\d+[\.\)]\s+)/i)
      .map((b) => b.trim())
      .filter((b) => b.length > 10);

    const parsedQs = [];
    for (const block of blocks) {
      const optRegex = /(?:^|\n|\s)([A-E])[\.\)]\s+([\s\S]*?)(?=(?:\n|\s)[A-E][\.\)]\s+|\n(?:Đáp án|Answer|Lời giải|Giải thích)\s*[:\.]|$)/gi;
      const matches = [...block.matchAll(optRegex)];
      if (matches.length < 2) continue;

      const firstOptIdx = block.search(/(?:^|\n|\s)[A-E][\.\)]\s+/);
      const stem = block.slice(0, firstOptIdx).replace(/^(?:Câu|Bài|Question)\s*\d+[\.\:\)]\s*/i, "").replace(/^\d+[\.\)]\s*/, "").trim();
      const options = matches.map((m) => m[2].trim());

      const ansMatch = block.match(/(?:Đáp án|Answer)\s*[:\.]?\s*([A-E])/i);
      const expMatch = block.match(/(?:Giải thích|Lời giải|Explanation)\s*[:\.]?\s*([\s\S]+)$/i);
      const ansIdx = ansMatch ? Math.max(0, "ABCDE".indexOf(ansMatch[1].toUpperCase())) : 0;

      if (stem && options.length >= 2) {
        parsedQs.push({
          id: uid("q"),
          level: "medium",
          stem,
          options,
          answer: Math.min(ansIdx, options.length - 1),
          explanation: expMatch ? expMatch[1].trim() : "",
          source_ref: "Tách trực tiếp từ PDF đề có sẵn"
        });
      }
    }

    if (!parsedQs.length) {
      toast("Không nhận diện được cấu trúc Câu 1... A. B. C. D. Hãy kiểm tra lại định dạng văn bản.", 4200);
      return;
    }
    state.currentQuiz = {
      id: uid("quiz"),
      title: $("#quizTitle").value.trim() || "Đề tách từ PDF (Offline)",
      domain: $("#specDomain").value,
      createdAt: new Date().toISOString(),
      specSummary: `${parsedQs.length} câu · Tách offline từ PDF`,
      questions: parsedQs
    };
    updateBadges();
    toast(`Đã bóc tách thành công ${parsedQs.length} câu hỏi! Hãy kiểm tra lại đáp án ở trình duyệt đề.`);
    switchView("editor");
  }

  async function loadSampleQuiz() {
    try {
      const res = await fetch("sample-quiz.json");
      if (!res.ok) throw new Error("Không tải được sample-quiz.json");
      const data = await res.json();
      state.currentQuiz = normalizeQuizData(data, data.title);
      updateBadges();
      toast("Đã nạp bộ đề mẫu!");
      switchView("editor");
    } catch (err) {
      toast("Không tải được đề mẫu: " + err.message);
    }
  }

  // ==================== VIEW 2: EDITOR & EXPORT ====================
  function bindEditorEvents() {
    $("#edSearch").addEventListener("input", renderEditor);
    $("#edFilterLevel").addEventListener("change", renderEditor);
    $("#btnAddQ").addEventListener("click", () => {
      if (!state.currentQuiz) {
        state.currentQuiz = {
          id: uid("quiz"),
          title: $("#quizTitle").value.trim() || "Bộ đề mới",
          domain: "general",
          createdAt: new Date().toISOString(),
          specSummary: "Tự biên soạn",
          questions: []
        };
      }
      state.currentQuiz.questions.push({
        id: uid("q"),
        level: "medium",
        stem: "Nhập nội dung câu hỏi mới...",
        options: ["Phương án A", "Phương án B", "Phương án C", "Phương án D"],
        answer: 0,
        explanation: "",
        source_ref: ""
      });
      updateBadges();
      renderEditor();
      toast("Đã thêm 1 câu hỏi mới ở cuối danh sách");
    });

    $("#btnSaveToLib").addEventListener("click", saveCurrentToLibrary);
    $("#btnStartFromEd").addEventListener("click", () => {
      if (!state.currentQuiz || !state.currentQuiz.questions.length) {
        toast("Chưa có câu hỏi để làm bài.");
        return;
      }
      switchView("quiz");
    });

    $("#btnExportJson").addEventListener("click", exportJson);
    $("#btnExportCsv").addEventListener("click", exportCsv);
    $("#btnExportWord").addEventListener("click", exportWordDoc);
    $("#btnPrintQuiz").addEventListener("click", () => window.print());
    $("#importJsonFile").addEventListener("change", (e) => importJsonFile(e.target.files[0], false));
  }

  function renderEditor() {
    const qz = state.currentQuiz;
    const listEl = $("#editorList");
    if (!qz) {
      $("#edTitleHeading").textContent = "Chưa có bộ đề nào";
      $("#edMeta").textContent = "Hãy tạo đề từ PDF, nạp JSON hoặc chọn đề từ Kho đề.";
      listEl.innerHTML = `<div class="empty-state">Chưa có câu hỏi để hiển thị.</div>`;
      return;
    }
    $("#edTitleHeading").textContent = qz.title;
    $("#edMeta").textContent = `${qz.questions.length} câu hỏi · ${qz.specSummary || ""}`;

    const kw = ($("#edSearch").value || "").trim().toLowerCase();
    const lv = $("#edFilterLevel").value;
    const filtered = qz.questions
      .map((q, realIdx) => ({ q, realIdx }))
      .filter(({ q }) => {
        if (lv !== "all" && q.level !== lv) return false;
        if (!kw) return true;
        return (q.stem + " " + q.options.join(" ") + " " + q.explanation + " " + q.source_ref).toLowerCase().includes(kw);
      });

    if (!filtered.length) {
      listEl.innerHTML = `<div class="empty-state">Không có câu hỏi nào khớp bộ lọc hiện tại.</div>`;
      return;
    }

    const letters = ["A", "B", "C", "D", "E"];
    listEl.innerHTML = filtered.map(({ q, realIdx }) => `
      <div class="q-edit-card" data-qidx="${realIdx}">
        <div class="row-between wrap" style="margin-bottom:8px">
          <div class="row-gap">
            <span class="tag accent">Câu ${realIdx + 1}</span>
            <select class="ed-level" style="width:auto;padding:4px 8px;font-size:0.82rem">
              <option value="easy" ${q.level === "easy" ? "selected" : ""}>Nhớ / Hiểu (Dễ)</option>
              <option value="medium" ${q.level === "medium" ? "selected" : ""}>Vận dụng (TB)</option>
              <option value="hard" ${q.level === "hard" ? "selected" : ""}>Phân tích (Khó)</option>
            </select>
          </div>
          <button class="btn-ghost sm ed-del">🗑️ Xóa câu</button>
        </div>

        <label class="field">
          <span>Câu hỏi</span>
          <textarea class="ed-stem" rows="2">${esc(q.stem)}</textarea>
        </label>

        <div class="q-edit-opts">
          ${q.options.map((opt, oi) => `
            <div class="opt-edit-row ${q.answer === oi ? "is-correct" : ""}">
              <input type="radio" name="ans_${realIdx}" class="ed-ans" value="${oi}" ${q.answer === oi ? "checked" : ""} title="Chọn làm đáp án đúng">
              <b>${letters[oi] || oi + 1}.</b>
              <input type="text" class="ed-opt" data-oidx="${oi}" value="${esc(opt)}">
            </div>
          `).join("")}
        </div>

        <div class="form-row">
          <label class="field" style="margin-bottom:0">
            <span>Giải thích chi tiết</span>
            <textarea class="ed-exp" rows="2">${esc(q.explanation)}</textarea>
          </label>
          <label class="field" style="margin-bottom:0">
            <span>Trích dẫn nguồn (Trang / Mục PDF)</span>
            <input type="text" class="ed-src" value="${esc(q.source_ref)}" placeholder="VD: Trang 14 · Mục 3.2">
          </label>
        </div>
      </div>
    `).join("");

    // Bind live edits
    listEl.querySelectorAll(".q-edit-card").forEach((card) => {
      const idx = Number(card.dataset.qidx);
      const q = qz.questions[idx];
      card.querySelector(".ed-level").addEventListener("change", (e) => { q.level = e.target.value; });
      card.querySelector(".ed-stem").addEventListener("input", (e) => { q.stem = e.target.value; });
      card.querySelector(".ed-exp").addEventListener("input", (e) => { q.explanation = e.target.value; });
      card.querySelector(".ed-src").addEventListener("input", (e) => { q.source_ref = e.target.value; });
      card.querySelectorAll(".ed-opt").forEach((inp) => {
        inp.addEventListener("input", (e) => { q.options[Number(inp.dataset.oidx)] = e.target.value; });
      });
      card.querySelectorAll(".ed-ans").forEach((rad) => {
        rad.addEventListener("change", (e) => {
          q.answer = Number(e.target.value);
          card.querySelectorAll(".opt-edit-row").forEach((row, oi) => row.classList.toggle("is-correct", oi === q.answer));
        });
      });
      card.querySelector(".ed-del").addEventListener("click", () => {
        qz.questions.splice(idx, 1);
        updateBadges();
        renderEditor();
      });
    });
  }

  function saveCurrentToLibrary() {
    if (!state.currentQuiz || !state.currentQuiz.questions.length) {
      toast("Chưa có câu hỏi để lưu.");
      return;
    }
    const existingIdx = state.library.findIndex((x) => x.id === state.currentQuiz.id);
    const copy = JSON.parse(JSON.stringify(state.currentQuiz));
    copy.updatedAt = new Date().toISOString();
    if (existingIdx >= 0) state.library[existingIdx] = copy;
    else state.library.unshift(copy);
    saveJson(STORAGE_KEYS.LIB, state.library);
    updateBadges();
    toast("Đã lưu bộ đề vào Kho đề offline!");
  }

  function downloadFile(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  function slugify(str) {
    return (str || "bo-de").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "bo-de";
  }

  function exportJson() {
    if (!state.currentQuiz) return toast("Chưa có bộ đề để xuất.");
    downloadFile(`${slugify(state.currentQuiz.title)}.json`, JSON.stringify(state.currentQuiz, null, 2), "application/json;charset=utf-8");
    toast("Đã tải xuống file JSON!");
  }

  function exportCsv() {
    if (!state.currentQuiz) return toast("Chưa có bộ đề để xuất.");
    const letters = ["A", "B", "C", "D", "E"];
    const cell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = [["STT", "Muc_do", "Cau_hoi", "A", "B", "C", "D", "E", "Dap_an", "Giai_thich", "Nguon_trich_dan"]];
    state.currentQuiz.questions.forEach((q, i) => {
      rows.push([
        i + 1, q.level, q.stem,
        q.options[0] || "", q.options[1] || "", q.options[2] || "", q.options[3] || "", q.options[4] || "",
        letters[q.answer] || "A", q.explanation, q.source_ref
      ]);
    });
    const csv = "\uFEFF" + rows.map((r) => r.map(cell).join(",")).join("\r\n");
    downloadFile(`${slugify(state.currentQuiz.title)}.csv`, csv, "text/csv;charset=utf-8");
    toast("Đã xuất file CSV (mở tốt bằng Excel / Anki)!");
  }

  function exportWordDoc() {
    if (!state.currentQuiz) return toast("Chưa có bộ đề để xuất.");
    const qz = state.currentQuiz;
    const letters = ["A", "B", "C", "D", "E"];
    const part1 = qz.questions.map((q, i) => `
      <p><b>Câu ${i + 1}.</b> ${esc(q.stem)}</p>
      <ul style="list-style:none;padding-left:14px">
        ${q.options.map((o, oi) => `<li><b>${letters[oi]}.</b> ${esc(o)}</li>`).join("")}
      </ul>
    `).join("");
    const part2 = qz.questions.map((q, i) => `
      <p><b>Câu ${i + 1}: ${letters[q.answer]}</b> ${q.source_ref ? `<i>(${esc(q.source_ref)})</i>` : ""}<br>
      ${esc(q.explanation || "Không có giải thích bổ sung.")}</p>
    `).join("");

    const docHtml = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><style>
      body{font-family:"Times New Roman",serif;font-size:13pt;line-height:1.45;color:#111}
      h1{font-size:16pt;text-align:center} h2{font-size:14pt;border-bottom:1px solid #333;padding-bottom:4px;margin-top:24px}
    </style></head><body>
      <h1>${esc(qz.title)}</h1>
      <p style="text-align:center"><i>Tổng số: ${qz.questions.length} câu trắc nghiệm</i></p>
      <h2>PHẦN I · ĐỀ THI</h2>${part1}
      <br clear="all" style="page-break-before:always">
      <h2>PHẦN II · ĐÁP ÁN &amp; GIẢI THÍCH CHI TIẾT</h2>${part2}
    </body></html>`;
    downloadFile(`${slugify(qz.title)}.doc`, "\uFEFF" + docHtml, "application/msword;charset=utf-8");
    toast("Đã xuất file Word (.doc) gồm 2 phần Đề thi + Đáp án!");
  }

  async function importJsonFile(file, saveDirectlyToLib) {
    if (!file) return;
    try {
      const txt = await file.text();
      const parsed = extractJsonBlock(txt);
      const qz = normalizeQuizData(parsed, file.name.replace(/\.json$/i, ""));
      state.currentQuiz = qz;
      if (saveDirectlyToLib) saveCurrentToLibrary();
      updateBadges();
      renderEditor();
      renderLibrary();
      toast(`Đã nhập bộ đề: ${qz.title} (${qz.questions.length} câu)`);
    } catch (err) {
      toast("Lỗi đọc file JSON: " + err.message, 4000);
    }
  }

  // ==================== VIEW 3: QUIZ RUNNER & ANTI-CHEAT PROCTOR ====================
  let proctorCleanup = null;

  function bindQuizEvents() {
    $("#btnStartPlay").addEventListener("click", () => startQuizSession(null));
    $("#btnPrevQ").addEventListener("click", () => gotoQ(state.runner.index - 1));
    $("#btnNextQ").addEventListener("click", () => gotoQ(state.runner.index + 1));
    $("#btnFlagQ").addEventListener("click", toggleFlagCurrent);
    $("#btnSubmitExam").addEventListener("click", () => finishQuizSession(false));
    $("#btnQuitQuiz").addEventListener("click", () => {
      if (state.runner && !state.runner.finished && state.runner.answers.some((a) => a !== null)) {
        if (!confirm("Thoát phiên làm bài hiện tại?")) return;
      }
      const wasStudent = state.runner && state.runner.isStudentOnline;
      stopTimer();
      stopProctoring();
      state.runner = null;
      if (wasStudent) {
        switchView("student");
        if (window.PDFQuizOnline && typeof window.PDFQuizOnline.refreshStudentIntro === "function") {
          window.PDFQuizOnline.refreshStudentIntro();
        }
      } else {
        renderQuizSetup();
      }
    });
    const ackBtn = $("#btnAckCheatWarn");
    if (ackBtn) {
      ackBtn.addEventListener("click", () => { $("#cheatWarnModal").hidden = true; });
    }
  }

  function renderQuizSetup() {
    if (state.runner && !state.runner.finished) return;
    stopProctoring();
    $("#quizRunner").hidden = true;
    $("#quizResult").hidden = true;
    $("#quizSetupCard").hidden = false;

    const qz = state.currentQuiz;
    if (!qz || !qz.questions.length) {
      $("#quizReadyTag").textContent = "0 câu hỏi";
      $("#quizSetupEmpty").hidden = false;
      $("#quizSetupBody").hidden = true;
      return;
    }
    $("#quizReadyTag").textContent = `${qz.questions.length} câu hỏi`;
    $("#quizSetupEmpty").hidden = true;
    $("#quizSetupBody").hidden = false;
    $("#qsTitle").textContent = qz.title;
  }

  function shuffleArr(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function formatDuration(sec) {
    const s = Math.max(0, Math.round(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
  }

  function updateProctorBadge() {
    const r = state.runner;
    const el = $("#qProctorBadge");
    if (!el) return;
    if (!r || !r.antiCheat) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    const maxV = r.maxViolations;
    el.textContent = maxV > 0
      ? `🛡️ Rời tab: ${r.violations}/${maxV}`
      : `🛡️ Rời tab: ${r.violations}`;
    el.className = `tag ${r.violations === 0 ? "easy" : (maxV > 0 && r.violations >= maxV - 1 ? "hard" : "medium")}`;
  }

  function stopProctoring() {
    document.body.classList.remove("proctor-active");
    const m = $("#cheatWarnModal");
    if (m) m.hidden = true;
    if (typeof proctorCleanup === "function") {
      proctorCleanup();
      proctorCleanup = null;
    }
  }

  function startProctoring() {
    stopProctoring();
    const r = state.runner;
    if (!r || !r.antiCheat) return;

    document.body.classList.add("proctor-active");
    let lastViolationTs = 0;
    let blurTimer = null;

    const recordViolation = (reason) => {
      if (!state.runner || state.runner.finished || !state.runner.antiCheat) return;
      const now = Date.now();
      // Debounce 2500ms so visibilitychange + blur don't double-count the same switch
      if (now - lastViolationTs < 2500) return;
      lastViolationTs = now;

      state.runner.violations += 1;
      state.runner.violationLogs.push({
        at: new Date().toISOString(),
        reason
      });
      updateProctorBadge();

      const v = state.runner.violations;
      const maxV = state.runner.maxViolations;

      if (maxV > 0 && v >= maxV) {
        state.runner.autoSubmittedByCheat = true;
        toast(`⛔ Bạn đã rời màn hình thi ${v}/${maxV} lần! Hệ thống tự động nộp bài.`, 5000);
        finishQuizSession(true);
        return;
      }

      const warnModal = $("#cheatWarnModal");
      const warnBody = $("#cheatWarnBody");
      if (warnModal && warnBody) {
        const remainMsg = maxV > 0
          ? `<br>Còn <b>${maxV - v}</b> lần cảnh báo — nếu vi phạm tới lần thứ <b>${maxV}</b>, bài thi sẽ bị <b>tự động nộp ngay lập tức</b>.`
          : `<br>Số lần rời màn hình của bạn đang được ghi nhận tự động vào bảng điểm.`;
        warnBody.innerHTML = `Hệ thống phát hiện bạn vừa <b>${esc(reason)}</b> (Vi phạm lần <b>${v}${maxV > 0 ? `/${maxV}` : ""}</b>).${remainMsg}`;
        warnModal.hidden = false;
      }
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        clearTimeout(blurTimer);
        recordViolation("chuyển tab / ẩn trình duyệt");
      }
    };

    const onBlur = () => {
      clearTimeout(blurTimer);
      // Grace period 1200ms to avoid false positives from OS toast/notifications
      blurTimer = setTimeout(() => {
        if (!document.hasFocus() && !document.hidden) {
          recordViolation("rời cửa sổ thi sang ứng dụng khác");
        }
      }, 1200);
    };

    const onFocus = () => {
      clearTimeout(blurTimer);
    };

    const blockCopy = (e) => {
      e.preventDefault();
      toast("🛡️ Chức năng sao chép bị tắt trong lúc thi.", 1800);
    };

    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && ["c", "x", "p", "u"].includes(String(e.key || "").toLowerCase())) {
        e.preventDefault();
        toast("🛡️ Phím tắt sao chép / in bị tắt trong lúc thi.", 1800);
      }
    };

    const onBeforeUnload = (e) => {
      if (state.runner && !state.runner.finished) {
        e.preventDefault();
        e.returnValue = "";
      }
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    document.addEventListener("copy", blockCopy);
    document.addEventListener("cut", blockCopy);
    document.addEventListener("contextmenu", blockCopy);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("beforeunload", onBeforeUnload);

    proctorCleanup = () => {
      clearTimeout(blurTimer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("copy", blockCopy);
      document.removeEventListener("cut", blockCopy);
      document.removeEventListener("contextmenu", blockCopy);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }

  function startQuizSession(subsetQuestions, onlineCfg = null) {
    const qz = onlineCfg ? onlineCfg.exam : state.currentQuiz;
    if (!qz || !qz.questions.length) return;
    const mode = onlineCfg ? "exam" : $("#playMode").value;
    const doShuffleQ = onlineCfg ? (onlineCfg.exam.shuffleQ !== false) : $("#optShuffleQ").checked;
    const doShuffleOpt = onlineCfg ? (onlineCfg.exam.shuffleOpt !== false) : $("#optShuffleOpt").checked;
    const mins = onlineCfg
      ? Math.max(1, parseInt(onlineCfg.exam.minutes, 10) || 20)
      : Math.max(1, parseInt($("#playMinutes").value, 10) || 15);
    const antiCheat = onlineCfg ? (onlineCfg.exam.antiCheat !== false) : false;
    const maxViolations = onlineCfg
      ? Math.max(0, parseInt(onlineCfg.exam.maxViolations ?? 3, 10) || 0)
      : 0;

    let list = (subsetQuestions || qz.questions).map((q, qIdx) => {
      const indexed = q.options.map((text, origIdx) => ({ text, origIdx, isCorrect: origIdx === q.answer }));
      const finalOpts = doShuffleOpt ? shuffleArr(indexed) : indexed;
      return {
        ...q,
        id: q.id || `q_${qIdx + 1}`,
        options: finalOpts.map((o) => o.text),
        origOptMap: finalOpts.map((o) => o.origIdx),
        origAnswer: q.answer,
        answer: finalOpts.findIndex((o) => o.isCorrect)
      };
    });
    if (doShuffleQ) list = shuffleArr(list);

    stopTimer();
    stopProctoring();
    state.runner = {
      title: qz.title + (subsetQuestions ? " (Làm lại câu sai)" : ""),
      mode,
      isStudentOnline: !!onlineCfg,
      onlineExam: onlineCfg ? onlineCfg.exam : null,
      studentInfo: onlineCfg ? onlineCfg.student : null,
      showExplainAfter: onlineCfg ? (onlineCfg.exam.showExplainAfter !== false) : true,
      antiCheat,
      maxViolations,
      violations: 0,
      violationLogs: [],
      autoSubmittedByCheat: false,
      submitStatus: null,
      submitError: "",
      lastSubmissionPayload: null,
      questions: list,
      answers: Array(list.length).fill(null),
      flags: Array(list.length).fill(false),
      index: 0,
      finished: false,
      startedAt: Date.now(),
      elapsedSec: 0,
      secLeft: mins * 60,
      timerId: null,
      reviewFilter: "all"
    };

    $("#quizSetupCard").hidden = true;
    $("#quizResult").hidden = true;
    $("#quizRunner").hidden = false;

    if (mode === "exam") {
      $("#qTimer").hidden = false;
      updateTimerDisplay();
      state.runner.timerId = setInterval(() => {
        if (!state.runner || state.runner.finished) return stopTimer();
        state.runner.secLeft -= 1;
        updateTimerDisplay();
        if (state.runner.secLeft <= 0) {
          toast("Hết giờ làm bài! Hệ thống tự động chấm điểm & hiển thị giải thích.");
          finishQuizSession(true);
        }
      }, 1000);
    } else {
      $("#qTimer").hidden = true;
    }

    if (antiCheat) startProctoring();
    updateProctorBadge();
    renderQuestion();
  }

  function stopTimer() {
    if (state.runner && state.runner.timerId) {
      clearInterval(state.runner.timerId);
      state.runner.timerId = null;
    }
  }

  function updateTimerDisplay() {
    $("#qTimer").textContent = formatDuration(state.runner.secLeft);
  }

  function gotoQ(newIdx) {
    const r = state.runner;
    if (!r) return;
    r.index = Math.max(0, Math.min(r.questions.length - 1, newIdx));
    renderQuestion();
  }

  function toggleFlagCurrent() {
    const r = state.runner;
    if (!r) return;
    r.flags[r.index] = !r.flags[r.index];
    renderQuestion();
  }

  function renderQuestion() {
    const r = state.runner;
    const q = r.questions[r.index];
    const picked = r.answers[r.index];
    const letters = ["A", "B", "C", "D", "E"];
    const lvText = { easy: "Nhớ / Hiểu", medium: "Vận dụng", hard: "Phân tích" };

    $("#qCounter").textContent = `Câu ${r.index + 1} / ${r.questions.length}`;
    const lvEl = $("#qLevelBadge");
    lvEl.textContent = lvText[q.level] || "Vận dụng";
    lvEl.className = `tag ${q.level || "medium"}`;
    $("#btnFlagQ").textContent = r.flags[r.index] ? "🚩 Đã cắm cờ" : "🚩 Cắm cờ";

    const hintEl = $("#examModeHint");
    hintEl.hidden = r.mode !== "exam";
    if (r.mode === "exam") {
      hintEl.textContent = r.antiCheat
        ? `🛡️ Chế độ Giám sát bật: Không chuyển tab hoặc rời cửa sổ thi${r.maxViolations > 0 ? ` (tự động nộp bài ở lần thứ ${r.maxViolations})` : ""}. Đáp án và giải thích hiển thị sau khi nộp bài.`
        : "🔒 Chế độ Thi thử: Đáp án và giải thích chi tiết sẽ hiển thị đầy đủ sau khi bạn nộp bài.";
    }

    const doneCount = r.answers.filter((a) => a !== null).length;
    $("#qAnsweredStat").textContent = `Đã làm: ${doneCount}/${r.questions.length}`;

    $("#qStem").textContent = q.stem;
    const lockedPractice = r.mode === "practice" && picked !== null;

    $("#qOptions").innerHTML = q.options.map((opt, oi) => {
      let cls = "opt-btn";
      if (lockedPractice) {
        if (oi === q.answer) cls += " correct";
        else if (oi === picked) cls += " wrong";
      } else if (oi === picked) {
        cls += " selected";
      }
      return `<button class="${cls}" data-oi="${oi}" ${lockedPractice ? "disabled" : ""}>
        <span class="opt-key">${letters[oi] || oi + 1}</span>
        <span>${esc(opt)}</span>
      </button>`;
    }).join("");

    $$("#qOptions .opt-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        r.answers[r.index] = Number(btn.dataset.oi);
        renderQuestion();
      });
    });

    const fb = $("#qFeedback");
    if (lockedPractice) {
      const isOk = picked === q.answer;
      fb.hidden = false;
      fb.className = `feedback-box ${isOk ? "ok" : "bad"}`;
      fb.innerHTML = `
        <b>${isOk ? "✅ Chính xác!" : `❌ Chưa đúng — Đáp án đúng là ${letters[q.answer]}`}</b>
        ${q.explanation ? `<div style="margin-top:6px">${esc(q.explanation)}</div>` : ""}
        ${q.source_ref ? `<div class="small-muted" style="margin-top:6px">📖 Trích dẫn: <b>${esc(q.source_ref)}</b></div>` : ""}
      `;
    } else {
      fb.hidden = true;
    }

    $("#btnPrevQ").disabled = r.index === 0;
    $("#btnNextQ").disabled = r.index === r.questions.length - 1;

    // Question grid
    $("#qGrid").innerHTML = r.questions.map((item, i) => {
      let cls = "q-dot";
      if (i === r.index) cls += " cur";
      if (r.flags[i]) cls += " flag";
      if (r.answers[i] !== null) {
        if (r.mode === "practice") cls += (r.answers[i] === item.answer ? " ok" : " bad");
        else cls += " done";
      }
      return `<button class="${cls}" data-gi="${i}">${i + 1}</button>`;
    }).join("");
    $$("#qGrid .q-dot").forEach((b) => b.addEventListener("click", () => gotoQ(Number(b.dataset.gi))));
  }

  function finishQuizSession(autoSubmit = false) {
    const r = state.runner;
    if (!r || r.finished) return;
    const unanswered = r.answers.filter((a) => a === null).length;
    if (!autoSubmit && r.mode === "exam" && unanswered > 0) {
      if (!confirm(`Bạn còn ${unanswered}/${r.questions.length} câu chưa chọn đáp án. Bạn vẫn muốn nộp bài và xem giải thích chi tiết?`)) {
        return;
      }
    }
    stopTimer();
    stopProctoring();
    r.finished = true;
    r.elapsedSec = Math.max(1, Math.round((Date.now() - r.startedAt) / 1000));
    r.reviewFilter = "all";

    $("#quizRunner").hidden = true;
    $("#quizResult").hidden = false;
    if (r.isStudentOnline && window.PDFQuizOnline && typeof window.PDFQuizOnline.submitStudentResult === "function") {
      r.submitStatus = "sending";
      renderQuizResult();
      window.PDFQuizOnline.submitStudentResult(r);
    } else {
      renderQuizResult();
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function renderQuizResult() {
    const r = state.runner;
    if (!r) return;
    const letters = ["A", "B", "C", "D", "E"];
    const lvLabel = { easy: "Nhớ / Hiểu", medium: "Vận dụng", hard: "Phân tích" };

    let correct = 0;
    let skipped = 0;
    const wrongList = [];
    const byLevel = { easy: [0, 0], medium: [0, 0], hard: [0, 0] };

    r.questions.forEach((q, i) => {
      const lv = byLevel[q.level] ? q.level : "medium";
      byLevel[lv][1] += 1;
      if (r.answers[i] === null) skipped += 1;
      if (r.answers[i] === q.answer) {
        correct += 1;
        byLevel[lv][0] += 1;
      } else {
        wrongList.push(q);
      }
    });

    const total = r.questions.length;
    const wrongCount = total - correct;
    const flagCount = r.flags.filter(Boolean).length;
    const pct = Math.round((correct / total) * 100);
    const score10 = ((correct / total) * 10).toFixed(1);

    // Evaluate weakest Bloom level
    const weakNotes = [];
    for (const [lv, [okCnt, totCnt]] of Object.entries(byLevel)) {
      if (totCnt > 0 && (okCnt / totCnt) < 0.7) {
        weakNotes.push(`${lvLabel[lv]} (${okCnt}/${totCnt})`);
      }
    }
    const gradeMsg = pct >= 90
      ? "🏆 Xuất sắc! Bạn nắm rất vững nội dung tài liệu."
      : pct >= 75
        ? "👍 Khá tốt! Hãy xem lại giải thích các câu sai để chốt kiến thức."
        : pct >= 50
          ? "📘 Đạt mức trung bình — nên đọc kỹ phần giải thích và trích dẫn trang ở các câu sai."
          : "⚠️ Chưa đạt — hãy xem kỹ giải thích từng câu bên dưới và bấm 'Làm lại các câu sai'.";

    const analysisMsg = weakNotes.length
      ? `${gradeMsg} Nhóm câu cần ưu tiên ôn lại: <b>${weakNotes.join(", ")}</b>.`
      : `${gradeMsg} Tỷ lệ đúng đồng đều ở mọi mức tư duy.`;

    const filter = r.reviewFilter || "all";
    const indexedItems = r.questions.map((q, i) => ({
      q, i,
      picked: r.answers[i],
      isOk: r.answers[i] === q.answer,
      isFlag: r.flags[i]
    })).filter((it) => {
      if (filter === "wrong") return !it.isOk;
      if (filter === "correct") return it.isOk;
      if (filter === "flag") return it.isFlag;
      return true;
    });

    const syncBanner = r.isStudentOnline
      ? (r.submitStatus === "sent"
          ? `<div class="sub-sync-banner ok">✅ Đã tự động gửi bảng điểm của <b>${esc(r.studentInfo?.name || "")}</b> lên hệ thống thành công!</div>`
          : r.submitStatus === "sending"
            ? `<div class="sub-sync-banner">⏳ Đang gửi kết quả bài làm của <b>${esc(r.studentInfo?.name || "")}</b> lên bảng điểm online...</div>`
            : r.submitStatus === "error"
              ? `<div class="sub-sync-banner bad">⚠️ Chưa gửi được điểm lên hệ thống: ${esc(r.submitError || "Lỗi mạng")} <button id="btnRetrySyncSub" class="btn-secondary sm" style="margin-left:8px">🔄 Gửi lại điểm</button></div>`
              : "")
      : "";

    const cheatBanner = r.antiCheat && r.violations > 0
      ? `<div class="sub-sync-banner bad">${r.autoSubmittedByCheat ? "⛔ <b>Bài thi đã bị tự động nộp</b> do vượt quá số lần rời màn hình cho phép" : "⚠️ <b>Cảnh báo giám sát</b>"}: Ghi nhận <b>${r.violations} lần</b> chuyển tab / rời cửa sổ thi (đã lưu vào bảng điểm).</div>`
      : "";

    const resEl = $("#quizResult");
    resEl.innerHTML = `
      ${syncBanner}
      ${cheatBanner}
      <div class="score-hero">
        <div>
          <div class="small-muted">${esc(r.title)} · Thời gian: <b>${formatDuration(r.elapsedSec)}</b>${skipped ? ` · Bỏ trống: <b>${skipped}</b>` : ""}</div>
          <div class="score-big">${correct}/${total} câu đúng (${score10} điểm · ${pct}%)</div>
          <div class="small-muted" style="margin-top:6px">
            Nhớ/Hiểu: <b>${byLevel.easy[0]}/${byLevel.easy[1]}</b> ·
            Vận dụng: <b>${byLevel.medium[0]}/${byLevel.medium[1]}</b> ·
            Phân tích: <b>${byLevel.hard[0]}/${byLevel.hard[1]}</b>
          </div>
        </div>
        <div class="row-gap wrap">
          ${!r.isStudentOnline && wrongList.length ? `<button id="btnRetryWrong" class="btn-primary">🔁 Làm lại ${wrongList.length} câu sai</button>` : ""}
          ${!r.isStudentOnline ? `<button id="btnRetryAll" class="btn-secondary">↻ Làm lại toàn bộ</button>` : ""}
          ${r.showExplainAfter ? `<button id="btnExportResultDoc" class="btn-ghost">📄 Xuất bài làm &amp; giải thích (.doc)</button>` : ""}
          ${!r.isStudentOnline ? `<button id="btnBackSetup" class="btn-ghost">Cấu hình lại</button>` : `<button id="btnBackStudentIntro" class="btn-secondary">← Quay về phòng thi</button>`}
        </div>
      </div>

      <div class="analysis-banner">📊 <b>Đánh giá tổng kết:</b> ${analysisMsg}</div>

      ${r.showExplainAfter ? `
      <div class="row-between wrap">
        <h3>💡 Giải thích chi tiết từng câu sau khi kết thúc bài</h3>
        <div class="review-filters">
          <button class="filter-btn ${filter === "all" ? "active" : ""}" data-rf="all">Tất cả (${total})</button>
          <button class="filter-btn ${filter === "wrong" ? "active" : ""}" data-rf="wrong">❌ Câu sai (${wrongCount})</button>
          <button class="filter-btn ${filter === "correct" ? "active" : ""}" data-rf="correct">✅ Câu đúng (${correct})</button>
          ${flagCount ? `<button class="filter-btn ${filter === "flag" ? "active" : ""}" data-rf="flag">🚩 Cắm cờ (${flagCount})</button>` : ""}
        </div>
      </div>

      ${indexedItems.length ? indexedItems.map(({ q, i, picked, isOk, isFlag }) => `
        <div class="review-item ${isOk ? "ok" : "bad"}">
          <div class="row-between wrap">
            <div class="row-gap wrap">
              <span class="tag accent">Câu ${i + 1}</span>
              <span class="tag ${q.level || "medium"}">${lvLabel[q.level] || "Vận dụng"}</span>
              ${isFlag ? `<span class="tag">🚩 Cắm cờ</span>` : ""}
            </div>
            <span class="tag ${isOk ? "easy" : "hard"}">${isOk ? "✅ Chính xác" : (picked === null ? "⚪ Chưa chọn" : "❌ Chọn sai")}</span>
          </div>

          <div style="font-weight:700;margin-top:8px;white-space:pre-wrap">${esc(q.stem)}</div>

          <div class="review-opts">
            ${q.options.map((opt, oi) => {
              const isRight = oi === q.answer;
              const isWrongPick = oi === picked && !isRight;
              let cls = "rev-opt";
              if (isRight) cls += " is-right";
              else if (isWrongPick) cls += " is-wrong-pick";
              let badge = "";
              if (isRight && oi === picked) badge = "✅ Bạn chọn · Đúng";
              else if (isRight) badge = "✅ Đáp án đúng";
              else if (isWrongPick) badge = "❌ Bạn đã chọn";
              return `<div class="${cls}">
                <span><b>${letters[oi] || oi + 1}.</b> ${esc(opt)}</span>
                ${badge ? `<span class="rev-opt-badge">${badge}</span>` : ""}
              </div>`;
            }).join("")}
          </div>

          <div class="rev-explain">
            <b>💡 Giải thích kết quả:</b> ${esc(q.explanation || "Câu hỏi này chưa có lời giải thích chi tiết (bạn có thể bổ sung trong tab Duyệt & Sửa đề).")}
            ${q.source_ref ? `<div class="small-muted" style="margin-top:6px">📖 <b>Trích dẫn nguồn:</b> ${esc(q.source_ref)}</div>` : ""}
          </div>
        </div>
      `).join("") : `<div class="empty-state">Không có câu hỏi nào trong mục lọc này.</div>`}
    
      ` : `<div class="empty-state">🔒 Người ra đề đã tắt chế độ hiển thị đáp án chi tiết cho kỳ thi này. Điểm của bạn đã được ghi nhận vào bảng điểm.</div>`}
    `;

    resEl.querySelectorAll("[data-rf]").forEach((btn) => {
      btn.addEventListener("click", () => {
        r.reviewFilter = btn.dataset.rf;
        renderQuizResult();
      });
    });
    const btnW = $("#btnRetryWrong");
    if (btnW) btnW.addEventListener("click", () => startQuizSession(wrongList));
    const btnAll = $("#btnRetryAll");
    if (btnAll) btnAll.addEventListener("click", () => startQuizSession(null));
    const btnDoc = $("#btnExportResultDoc");
    if (btnDoc) btnDoc.addEventListener("click", exportExamResultDoc);
    const btnBack = $("#btnBackSetup");
    if (btnBack) btnBack.addEventListener("click", () => { state.runner = null; renderQuizSetup(); });
    const btnStuBack = $("#btnBackStudentIntro");
    if (btnStuBack) btnStuBack.addEventListener("click", () => {
      state.runner = null;
      switchView("student");
      if (window.PDFQuizOnline && typeof window.PDFQuizOnline.refreshStudentIntro === "function") {
        window.PDFQuizOnline.refreshStudentIntro();
      }
    });
    const btnRetrySync = $("#btnRetrySyncSub");
    if (btnRetrySync && window.PDFQuizOnline) {
      btnRetrySync.addEventListener("click", () => window.PDFQuizOnline.retryStudentSubmit(r));
    }
  }

  function exportExamResultDoc() {
    const r = state.runner;
    if (!r) return;
    const letters = ["A", "B", "C", "D", "E"];
    const correct = r.questions.filter((q, i) => r.answers[i] === q.answer).length;
    const score10 = ((correct / r.questions.length) * 10).toFixed(1);
    const body = r.questions.map((q, i) => {
      const picked = r.answers[i];
      const ok = picked === q.answer;
      return `<div style="margin-bottom:14px;padding:8px;border:1px solid #ccc">
        <p><b>Câu ${i + 1} (${ok ? "ĐÚNG" : "SAI"}):</b> ${esc(q.stem)}</p>
        <p>Bạn chọn: <b>${picked !== null ? `${letters[picked]}. ${esc(q.options[picked])}` : "(Bỏ trống)"}</b><br>
        Đáp án đúng: <b>${letters[q.answer]}. ${esc(q.options[q.answer])}</b></p>
        <p><b>Giải thích:</b> ${esc(q.explanation || "")} ${q.source_ref ? `<i>(${esc(q.source_ref)})</i>` : ""}</p>
      </div>`;
    }).join("");
    const docHtml = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><style>
      body{font-family:"Times New Roman",serif;font-size:12.5pt;line-height:1.45;color:#111}
      h1{font-size:16pt;text-align:center}
    </style></head><body>
      <h1>KẾT QUẢ &amp; GIẢI THÍCH CHI TIẾT</h1>
      <p style="text-align:center"><b>${esc(r.title)}</b><br>Điểm: <b>${correct}/${r.questions.length} (${score10} điểm)</b> · Thời gian: ${formatDuration(r.elapsedSec)}</p>
      ${body}
    </body></html>`;
    downloadFile(`ket-qua-${slugify(r.title)}.doc`, "\uFEFF" + docHtml, "application/msword;charset=utf-8");
    toast("Đã xuất file Word kết quả & giải thích chi tiết!");
  }

  // ==================== VIEW 4: LIBRARY ====================
  function bindLibraryEvents() {
    $("#importLibJson").addEventListener("change", (e) => {
      importJsonFile(e.target.files[0], true);
      e.target.value = "";
    });
  }

  function renderLibrary() {
    const el = $("#libraryList");
    if (!state.library.length) {
      el.innerHTML = `<div class="empty-state">Kho đề đang trống. Sau khi tạo đề ở Bước 1, bấm <b>💾 Lưu vào Kho đề</b> để cất giữ offline.</div>`;
      return;
    }
    el.innerHTML = state.library.map((qz, idx) => `
      <div class="lib-card">
        <div>
          <h3>${esc(qz.title)}</h3>
          <div class="small-muted" style="margin-top:4px">${qz.questions.length} câu hỏi · ${esc(qz.specSummary || "")}</div>
          <div class="small-muted">${new Date(qz.updatedAt || qz.createdAt).toLocaleString("vi-VN")}</div>
        </div>
        <div class="row-gap wrap">
          <button class="btn-primary sm" data-play="${idx}">▶ Làm bài</button>
          <button class="btn-secondary sm" data-edit="${idx}">✏️ Sửa</button>
          <button class="btn-ghost sm" data-del="${idx}">🗑️</button>
        </div>
      </div>
    `).join("");

    el.querySelectorAll("[data-play]").forEach((b) => b.addEventListener("click", () => {
      state.currentQuiz = JSON.parse(JSON.stringify(state.library[Number(b.dataset.play)]));
      state.runner = null;
      updateBadges();
      switchView("quiz");
    }));
    el.querySelectorAll("[data-edit]").forEach((b) => b.addEventListener("click", () => {
      state.currentQuiz = JSON.parse(JSON.stringify(state.library[Number(b.dataset.edit)]));
      updateBadges();
      switchView("editor");
    }));
    el.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", () => {
      const idx = Number(b.dataset.del);
      if (!confirm(`Xóa bộ đề "${state.library[idx].title}" khỏi kho?`)) return;
      state.library.splice(idx, 1);
      saveJson(STORAGE_KEYS.LIB, state.library);
      updateBadges();
      renderLibrary();
      toast("Đã xóa khỏi Kho đề");
    }));
  }

  // ==================== SETTINGS MODAL ====================
  function bindSettingsEvents() {
    $("#btnSettings").addEventListener("click", openSettings);
    $("#btnCloseSettings").addEventListener("click", closeSettings);
    $("#settingsModal").addEventListener("click", (e) => { if (e.target.id === "settingsModal") closeSettings(); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeSettings(); });

    $("#apiModelSelect").addEventListener("change", (e) => {
      $("#customModelField").hidden = e.target.value !== "custom";
    });
    $("#btnFetchModels").addEventListener("click", fetchAvailableModels);
    $("#btnSaveSettings").addEventListener("click", () => {
      state.settings.apiKey = $("#apiKeyInput").value.trim();
      state.settings.model = $("#apiModelSelect").value;
      state.settings.customModel = $("#customModelInput").value.trim();
      saveJson(STORAGE_KEYS.SETTINGS, state.settings);
      renderApiNotice();
      closeSettings();
      toast("Đã lưu cài đặt API trên trình duyệt!");
    });
    $("#btnClearKey").addEventListener("click", () => {
      state.settings.apiKey = "";
      $("#apiKeyInput").value = "";
      saveJson(STORAGE_KEYS.SETTINGS, state.settings);
      renderApiNotice();
      toast("Đã xóa API Key khỏi trình duyệt");
    });
  }

  async function fetchAvailableModels() {
    const key = ($("#apiKeyInput").value || state.settings.apiKey || "").trim();
    const stEl = $("#modelFetchStatus");
    if (!key) {
      stEl.textContent = "Hãy dán Gemini API Key trước rồi bấm Quét model.";
      return;
    }
    stEl.textContent = "⏳ Đang quét danh sách model khả dụng từ Google AI...";
    $("#btnFetchModels").disabled = true;
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
      const models = (data.models || [])
        .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes("generateContent"))
        .map((m) => ({
          id: String(m.name || "").replace(/^models\//, ""),
          label: m.displayName || m.name
        }))
        .filter((m) => /^gemini-/i.test(m.id) && !/embedding|imagen|veo|tts|audio-only/i.test(m.id));
      if (!models.length) throw new Error("Không tìm thấy model generateContent nào.");

      const sel = $("#apiModelSelect");
      const prev = sel.value;
      sel.innerHTML = models.map((m) => `<option value="${esc(m.id)}">${esc(m.id)} — ${esc(m.label)}</option>`).join("")
        + `<option value="custom">Tự nhập tên model khác...</option>`;
      const preferred = models.find((m) => m.id === prev)
        || models.find((m) => /gemini-3\.5-flash-lite/i.test(m.id))
        || models.find((m) => /flash/i.test(m.id))
        || models[0];
      sel.value = preferred.id;
      $("#customModelField").hidden = true;
      stEl.textContent = `✅ Tìm thấy ${models.length} model hoạt động! Đã chọn: ${preferred.id}`;
    } catch (err) {
      stEl.textContent = `❌ Quét thất bại: ${err.message}`;
    } finally {
      $("#btnFetchModels").disabled = false;
    }
  }

  function openSettings() {
    $("#apiKeyInput").value = state.settings.apiKey || "";
    const sel = $("#apiModelSelect");
    const savedModel = state.settings.model || "gemini-3.5-flash-lite";
    const hasOpt = [...sel.options].some((o) => o.value === savedModel);
    if (!hasOpt && savedModel !== "custom") {
      const opt = document.createElement("option");
      opt.value = savedModel;
      opt.textContent = savedModel;
      sel.insertBefore(opt, sel.lastElementChild);
    }
    sel.value = savedModel;
    $("#customModelInput").value = state.settings.customModel || "";
    $("#customModelField").hidden = sel.value !== "custom";
    $("#modelFetchStatus").textContent = "";
    $("#settingsModal").hidden = false;
  }
  function closeSettings() {
    $("#settingsModal").hidden = true;
  }

  function renderApiNotice() {
    const el = $("#apiKeyNotice");
    const hasKey = !!(state.settings.apiKey || "").trim();
    const model = state.settings.model === "custom" ? (state.settings.customModel || "custom") : (state.settings.model || "gemini-3.5-flash-lite");
    el.innerHTML = hasKey
      ? `✅ Đã cấu hình Gemini API Key · Model: <b>${esc(model)}</b> (chỉ lưu cục bộ trong trình duyệt)`
      : `⚠️ Chưa nhập Gemini API Key. Bấm <b>⚙️ Cài đặt</b> ở góc trên để dán key, hoặc chuyển sang tab <b>📋 Không cần API</b>.`;
  }

  window.PDFQuizCore = {
    state,
    STORAGE_KEYS,
    $, $$,
    esc, uid, toast,
    loadJson, saveJson,
    switchView, updateBadges,
    renderEditor, renderLibrary,
    openSettings, closeSettings,
    startQuizSession, renderQuizResult,
    downloadFile, slugify, formatDuration
  };

  document.addEventListener("DOMContentLoaded", () => {
    init();
    if (window.PDFQuizOnline && typeof window.PDFQuizOnline.init === "function") {
      window.PDFQuizOnline.init();
    }
  });
})();
