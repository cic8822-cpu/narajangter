const $ = (s) => document.querySelector(s);
const NS = "http://www.w3.org/2000/svg";
const PAGES = [["overview", "개요"], ["contracts", "계약 목록"], ["firms", "업체 현황"], ["patterns", "입찰 패턴 검토 지표"], ["report", "보고서 생성"]];
let csrf = "", status = null, meta = { methods: [], regions: [] };
const F = { from: "", to: "", q: "", methods: [], regions: [], keywordOnly: false, kw: "" };

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") el.className = v; else if (k.startsWith("on")) el.addEventListener(k.slice(2), v); else if (v !== undefined && v !== false) el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}
const fill = (el, ...kids) => el.replaceChildren(...kids.flat().filter((k) => k !== null && k !== undefined && k !== false));
const fmt = (n) => (n === null || n === undefined ? "-" : Number(n).toLocaleString("ko-KR"));
const won = (a) => (a >= 1e8 ? `${(a / 1e8).toLocaleString("ko-KR", { maximumFractionDigits: 1 })}억원` : `${Math.round(a / 1e4).toLocaleString("ko-KR")}만원`);

async function api(path, opt = {}) {
  const init = { credentials: "same-origin", headers: {} };
  if (opt.body !== undefined) { init.method = "POST"; init.headers["content-type"] = "application/json"; init.headers["x-csrf-token"] = csrf; init.body = JSON.stringify(opt.body); }
  else if (opt.post) { init.method = "POST"; init.headers["x-csrf-token"] = csrf; }
  const r = await fetch(path, init);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `요청 실패 (${r.status})`);
  return data;
}
const qs = () => {
  const p = new URLSearchParams();
  if (F.from) p.set("from", F.from); if (F.to) p.set("to", F.to); if (F.q) p.set("q", F.q);
  if (F.methods.length) p.set("methods", F.methods.join(",")); if (F.regions.length) p.set("regions", F.regions.join(","));
  if (F.keywordOnly) p.set("keywordOnly", "1"); if (F.kw) p.set("kw", F.kw);
  return p;
};

function multi(label, options, selected, onChange) {
  let cur = [...selected];
  const text = () => (cur.length ? `${label} (${cur.length})` : `${label} 전체`);
  const sum = h("summary", {}, text());
  const pop = h("div", { class: "pop" }, ...options.map((o) => {
    const cb = h("input", { type: "checkbox", value: o });
    cb.checked = cur.includes(o);
    cb.addEventListener("change", () => {
      cur = cb.checked ? [...new Set([...cur, o])] : cur.filter((x) => x !== o);
      sum.textContent = text();
      onChange([...cur]);
    });
    return h("label", {}, cb, o);
  }));
  return h("details", { class: "ms" }, sum, pop);
}

function filterBar(rerender) {
  const upd = (k) => (e) => { F[k] = e.target.value; };
  const box = h("div", { class: "filters" },
    h("label", {}, "계약 시작일", h("input", { type: "date", value: F.from, onchange: upd("from") })),
    h("label", {}, "계약 종료일", h("input", { type: "date", value: F.to, onchange: upd("to") })),
    h("label", {}, "계약제목", h("input", { type: "search", placeholder: "제목 검색", value: F.q, onchange: upd("q") })),
    h("label", {}, "계약방법", multi("계약방법", meta.methods, F.methods, (v) => { F.methods = v; })),
    h("label", {}, "지역(수요기관 시·도)", multi("지역", meta.regions, F.regions, (v) => { F.regions = v; })),
    h("label", {}, "추가 키워드(쉼표)", h("input", { value: F.kw, placeholder: "예: 생활복", onchange: upd("kw") })),
    h("label", {}, "키워드 일치만", h("input", { type: "checkbox", checked: F.keywordOnly, onchange: (e) => { F.keywordOnly = e.target.checked; } })),
    h("button", { onclick: rerender }, "조회"),
    h("button", { class: "ghost", onclick: () => { Object.assign(F, { from: "", to: "", q: "", methods: [], regions: [], keywordOnly: false, kw: "" }); route(); } }, "필터 초기화"));
  return box;
}

function bars(items, { orange = false } = {}) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return h("div", { class: "bars" }, ...items.map((i) => h("div", { class: "row" }, h("span", { class: "lab", title: i.label }, i.label), h("div", { class: orange ? "bar o" : "bar", style: `width:${Math.max(2, (i.value / max) * 60)}%` }), h("span", { class: "val" }, i.text ?? fmt(i.value)))));
}

function columns(items, w = 520, hgt = 200) {
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${w} ${hgt}`); svg.setAttribute("width", "100%"); svg.setAttribute("role", "img");
  const max = Math.max(1, ...items.map((i) => i.value));
  const slot = (w - 20) / Math.max(1, items.length);
  items.forEach((it, i) => {
    const bh = ((hgt - 50) * it.value) / max, x = 10 + i * slot + slot * 0.2, bw = slot * 0.6;
    const r = document.createElementNS(NS, "rect");
    r.setAttribute("x", x); r.setAttribute("y", hgt - 28 - bh); r.setAttribute("width", bw); r.setAttribute("height", bh); r.setAttribute("rx", 4); r.setAttribute("fill", "#0aa5a0");
    const t1 = document.createElementNS(NS, "text"); t1.setAttribute("x", x + bw / 2); t1.setAttribute("y", hgt - 32 - bh); t1.setAttribute("text-anchor", "middle"); t1.setAttribute("font-size", "12"); t1.textContent = fmt(it.value);
    const t2 = document.createElementNS(NS, "text"); t2.setAttribute("x", x + bw / 2); t2.setAttribute("y", hgt - 10); t2.setAttribute("text-anchor", "middle"); t2.setAttribute("font-size", "12"); t2.setAttribute("fill", "#64748b"); t2.textContent = it.label;
    svg.append(r, t1, t2);
  });
  return svg;
}

const gradeTag = (g) => h("span", { class: `tag g-${g.slice(0, 2)}` }, g);
const view = () => $("#view");
const busy = (msg = "불러오는 중…") => fill(view(), h("p", { class: "sub" }, msg));
const fail = (e) => fill(view(), h("div", { class: "warnbox" }, `오류: ${e.message}`));

const pages = {
  async overview() {
    const draw = async () => {
      const o = await api(`/api/overview?${qs()}`);
      fill(out, 
        o.warning ? h("div", { class: "warnbox" }, o.warning, " ", h("button", { class: "ghost", disabled: true, title: "API 키 입력 후 사용 가능" }, "이 조건으로 증분 수집")) : null,
        h("div", { class: "kpis" },
          kpi("총 계약 건수", fmt(o.kpi.count)), kpi("총 계약금액", won(o.kpi.amount)), kpi("참여(낙찰) 업체 수", fmt(o.kpi.firms)),
          kpi(`평균 낙찰률(%) · ${o.kpi.avgRateBasis}`, o.kpi.avgRate === null ? "-" : o.kpi.avgRate.toFixed(2))),
        h("div", { class: "grid2" },
          h("div", { class: "card" }, h("h2", {}, "학년도별 계약 건수 (나라장터 등록 기준)"), columns(o.bySchoolYear.map((x) => ({ label: x.key, value: x.count })))),
          h("div", { class: "card" }, h("h2", {}, "계약방법별 건수 (나라장터 등록 기준)"), bars(o.byMethod.map((x) => ({ label: x.key, value: x.count }))))),
        h("div", { class: "card" }, h("h2", {}, "지역별 계약 건수 (수요기관 시·도, 나라장터 등록 기준)"), bars(o.byRegion.map((x) => ({ label: x.key, value: x.count })))));
    };
    const out = h("div");
    fill(view(), h("h1", {}, "개요"), h("div", { class: "sub" }, "계약체결일 기준 · 나라장터 등록 기준 · 지역은 수요기관 소재 시·도"), filterBar(() => draw().catch(fail)), out);
    await draw();
    function kpi(l, v) { return h("div", { class: "card kpi" }, h("div", { class: "v" }, v), h("div", { class: "l" }, l)); }
  },
  async contracts() {
    let page = 1;
    const out = h("div");
    const draw = async () => {
      const p = qs(); p.set("page", page); p.set("size", 50);
      const o = await api(`/api/contracts?${p}`);
      const pages_ = Math.max(1, Math.ceil(o.total / o.size));
      fill(out, h("div", { class: "card" },
        h("table", {}, h("thead", {}, h("tr", {}, ["계약일", "계약제목", "시·도", "기관", "계약방법", "금액(원)", "낙찰률(%)", "응찰", "낙찰 업체", "키워드"].map((t, i) => h("th", { class: [5, 6, 7].includes(i) ? "n" : "" }, t)))),
          h("tbody", {}, o.rows.map((r) => h("tr", {}, h("td", {}, r.date), h("td", {}, r.title ?? ""), h("td", {}, r.region), h("td", {}, r.agencyType), h("td", {}, r.method), h("td", { class: "n" }, fmt(r.amount)), h("td", { class: "n" }, r.winnerRate === null ? "-" : r.winnerRate.toFixed(2)), h("td", { class: "n" }, r.bidders), h("td", {}, r.winnerId), h("td", {}, r.keywordHit ? h("span", { class: "tag kw" }, "키워드 일치") : ""))))),
        h("div", { class: "pager" }, h("button", { class: "ghost", disabled: page <= 1, onclick: () => { page--; draw(); } }, "이전"), `${page} / ${pages_} 쪽 · 총 ${fmt(o.total)}건`, h("button", { class: "ghost", disabled: page >= pages_, onclick: () => { page++; draw(); } }, "다음"))));
    };
    fill(view(), h("h1", {}, "계약 목록"), h("div", { class: "sub" }, "계약제목은 자유 검색어, 키워드는 수집 범위 키워드(교복·학생복·동복·하복·체육복)입니다."), filterBar(() => { page = 1; draw().catch(fail); }), out);
    await draw();
  },
  async firms() {
    const out = h("div");
    const draw = async () => {
      const o = await api(`/api/firms?${qs()}`);
      fill(out, h("div", { class: "card" }, h("table", {}, h("thead", {}, h("tr", {}, ["업체(식별 코드)", "계약 건수", "계약금액", "평균 낙찰률(경쟁입찰)", "참여 지역", "학년도별 추이"].map((t, i) => h("th", { class: [1, 2, 3].includes(i) ? "n" : "" }, t)))),
        h("tbody", {}, o.rows.slice(0, 200).map((r) => h("tr", {}, h("td", {}, r.firmId), h("td", { class: "n" }, fmt(r.count)), h("td", { class: "n" }, won(r.amount)), h("td", { class: "n" }, r.avgRate === null ? "-" : r.avgRate.toFixed(2)), h("td", {}, r.regions.length > 3 ? `${r.regions.slice(0, 3).join(", ")} 외 ${r.regions.length - 3}` : r.regions.join(", ")), h("td", {}, Object.entries(r.byYear).map(([y, n]) => `${y}:${n}`).join("  ")))))),
        h("div", { class: "small" }, `업체 ${fmt(o.rows.length)}곳 중 상위 200곳 표시. 사업자번호·소재지는 API 제공 여부 확인(P0) 후 표시됩니다.`)));
    };
    fill(view(), h("h1", {}, "업체 현황"), h("div", { class: "sub" }, "낙찰 업체 기준 집계 · 평균 낙찰률은 경쟁입찰 건만"), filterBar(() => draw().catch(fail)), out);
    await draw();
  },
  async patterns() {
    const o = await api("/api/patterns");
    const g = o.gradeCounts;
    const detail = (f) => h("details", { class: "row" }, h("summary", {}, `${f.firmId} — ${f.gradeLabel}`),
      h("table", {}, h("thead", {}, h("tr", {}, ["지표", "상태", "적용 건수 n", "발동 k", "p", "q(BH)", "정상일 수 있는 사유"].map((t) => h("th", {}, t)))),
        h("tbody", {}, Object.entries(f.indicators).map(([id, r]) => h("tr", {}, h("td", {}, id), h("td", {}, r.status), h("td", { class: "n" }, r.n), h("td", { class: "n" }, r.k), h("td", { class: "n" }, r.p === undefined ? "-" : r.p.toExponential(2)), h("td", { class: "n" }, r.q === undefined ? "-" : r.q.toExponential(2)), h("td", { class: "small" }, o.reasons[id]))))));
    const listOf = (pred) => h("table", {}, h("tbody", {}, o.firms.filter(pred).map((f) => h("tr", {}, h("td", {}, detail(f)), h("td", {}, gradeTag(f.grade)), h("td", { class: "denom" }, `발동 ${f.firedGroups} / 적용 가능 ${f.applicableGroups}`)))));
    const top = o.firms.filter((f) => f.grade === "중점 검토 후보" || f.grade === "우선 검토");
    const noGrade = o.firms.filter((f) => f.grade.startsWith("등급 없음"));
    fill(view(), 
      h("h1", {}, "입찰 패턴 검토 지표"), h("div", { class: "sub" }, `${o.config.thresholdVersion} · 업체 ${fmt(o.totalFirms)}곳 분석 · 나라장터 등록 기준 · ${o.notice}`),
      h("div", { class: "kpis" },
        [["중점 검토 후보", g["중점 검토 후보"], "warn"], ["우선 검토", g["우선 검토"], "warn"], ["참고(기본 접힘)", g["참고"], ""], ["비발동 / 표본부족", `${g["비발동"]} / ${g["표본부족"]}`, ""]].map(([l, v, c]) => h("div", { class: `card kpi ${c}` }, h("div", { class: "v" }, v), h("div", { class: "l" }, l)))),
      h("div", { class: "card" }, h("h2", {}, "추가 검토 후보(중점·우선) — 분모는 적용 가능 그룹 수"),
        top.length ? listOf((f) => f.grade === "중점 검토 후보" || f.grade === "우선 검토") : h("p", { class: "small" }, "해당 업체가 없습니다."),
        h("details", {}, h("summary", {}, `참고 등급 ${g["참고"]}곳 펼치기 (후보 아님)`), listOf((f) => f.grade === "참고")),
        noGrade.length ? h("details", {}, h("summary", {}, `등급 없음 ${noGrade.length}곳(적용 가능 그룹이 1개 이하, 지표만 나열)`), listOf((f) => f.grade.startsWith("등급 없음"))) : null),
      h("div", { class: "grid2", style: "margin-top:14px" },
        h("div", { class: "card" }, h("h2", {}, "지표별 발동률"), bars(Object.entries(o.caseRates).map(([id, r]) => ({ label: `${id} (${fmt(r.fired)}/${fmt(r.evaluated)})`, value: r.rate * 100, text: `${(r.rate * 100).toFixed(1)}%` })), { orange: true }),
          h("p", { class: "small" }, "발동률 5%는 담합 확률이 아니며 상대 기준에 따라 일정 비율이 항상 걸러집니다.")),
        h("div", { class: "card" }, h("h2", {}, "시·도별 평균 낙찰률(경쟁입찰)"), bars(o.regionRates.map((r) => ({ label: r.region, value: r.avg, text: `${r.avg.toFixed(2)}% (n=${r.n})` }))))),
      h("div", { class: "card" }, h("h2", {}, "집계에서 빠진 건수(참고용·제약)"),
        h("table", {}, h("tbody", {}, h("tr", {}, h("td", {}, "비교 집단 30건 미만(참고용)"), h("td", { class: "n" }, fmt(o.excluded.smallCohort))), h("tr", {}, h("td", {}, "구조적 제약 시장(10건 미만 또는 업체 4곳 이하)"), h("td", { class: "n" }, fmt(o.excluded.structuralMarket))), h("tr", {}, h("td", {}, "취소·해지"), h("td", { class: "n" }, fmt(o.excluded.cancelled))))),
        h("p", { class: "small" }, `I6은 구조적 제약 시장을 제외한 값입니다. 제외된 시장의 응찰 2곳 이하 비율: ${o.i6Structural.evaluated ? `${(100 * o.i6Structural.fired / o.i6Structural.evaluated).toFixed(1)}% (${fmt(o.i6Structural.fired)}/${fmt(o.i6Structural.evaluated)}건)` : "해당 건 없음"}`),
        o.notes.map((n) => h("p", { class: "small" }, n))),
      h("div", { class: "card", style: "margin-top:14px" }, h("h2", {}, "순열 시뮬레이션(무작위 응찰·낙찰 세계와 비교)"), simBox(o)));
    function simBox(o2) {
      const box = h("div");
      const paint = (s, prog) => {
        fill(box, 
          prog && prog.done < prog.total ? h("p", { class: "small" }, `실행 중 ${prog.done} / ${prog.total}`) : null,
          s ? h("div", {}, h("p", {}, s.statement), h("table", {}, h("thead", {}, h("tr", {}, ["등급", "실제", "귀무 평균", "귀무 95% 구간", "구간 안"].map((t) => h("th", {}, t)))), h("tbody", {}, s.bands.filter((b) => ["중점 검토 후보", "우선 검토", "참고"].includes(b.grade)).map((b) => h("tr", {}, h("td", {}, b.grade), h("td", { class: "n" }, b.actual), h("td", { class: "n" }, b.nullMean.toFixed(1)), h("td", { class: "n" }, `${b.lo.toFixed(1)} ~ ${b.hi.toFixed(1)}`), h("td", {}, b.withinNull ? "예" : "아니오")))))) : h("p", { class: "small" }, "아직 실행하지 않았습니다. 횟수가 많을수록 시간이 걸립니다."),
          h("button", { class: "ghost", onclick: async () => { try { await api("/api/simulate", { body: { runs: 100 } }); poll(); } catch (e) { alert(e.message); } } }, "100회 실행"));
      };
      const poll = async () => { const p = await api("/api/patterns"); paint(p.simulation, p.simProgress); if (p.simProgress && p.simProgress.done < p.simProgress.total) setTimeout(poll, 1500); };
      paint(o2.simulation, o2.simProgress);
      return box;
    }
    $("#wm").hidden = status.dataKind !== "real";
  },
  async report() {
    const out = h("div");
    const btn = h("button", { onclick: async () => {
      btn.disabled = true; fill(out, h("p", { class: "sub" }, "생성 중입니다…"));
      try {
        const r = await api("/api/report", { post: true });
        fill(out, h("div", { class: "card" }, h("h2", {}, "생성 완료"), h("p", { class: "small" }, r.dir), r.note ? h("p", { class: "warnbox" }, r.note) : null,
          h("table", {}, h("tbody", {}, r.files.map((f) => h("tr", {}, h("td", {}, f.kind), h("td", {}, f.name), h("td", { class: "n" }, `${fmt(f.bytes)} 바이트`), h("td", {}, h("a", { href: `/reports/${encodeURIComponent(r.dir.split(/[\\/]/).pop())}/${encodeURIComponent(f.name)}` }, "내려받기")))))),
          h("h2", { style: "margin-top:12px" }, "자동 검증"), h("table", {}, h("tbody", {}, Object.entries(r.checks).map(([k, v]) => h("tr", {}, h("td", {}, k), h("td", {}, v ? "통과" : "실패"))))),
          h("p", { class: "small" }, "한컴오피스 열람 확인은 사람이 직접 해야 합니다(자동 검증 통과, 사용자 확인 대기).")));
      } catch (e) { fill(out, h("div", { class: "warnbox" }, `생성 실패: ${e.message}`)); }
      btn.disabled = false;
    } }, "보고서 생성(상세·요약·스냅샷" + (status.dataKind === "real" ? "·대외비 부록)" : ")"));
    fill(view(), h("h1", {}, "보고서 생성"),
      h("div", { class: "card" }, h("p", {}, `기준 데이터셋 ${status.hash.slice(0, 16)}… (${fmt(status.count)}행, ${status.from} ~ ${status.to}) 기준으로 생성합니다. 직원 PC에서 증분 갱신한 데이터는 조회용이며 보고서 수치에는 반영되지 않습니다.`),
        h("p", { class: "small" }, `${status.thresholdVersion} · 본문 업체는 익명 코드이고, 익명 코드와 식별자 대응표는 별도 대외비 파일로 분리됩니다.`), btn), out);
    $("#wm").hidden = status.dataKind !== "real";
  },
};

async function route() {
  const key = location.hash.slice(1) || "overview";
  fill($("#nav"), ...PAGES.map(([k, l]) => h("a", { href: `#${k}`, class: k === key ? "on" : "" }, l)));
  $("#wm").hidden = true;
  busy();
  try { await (pages[key] ?? pages.overview)(); } catch (e) { fail(e); }
}

async function init() {
  csrf = (await api("/api/session")).csrf;
  status = await api("/api/status");
  meta = await api("/api/filters");
  fill($("#status"), h("div", {}, "수집 범위 ", h("b", {}, `${status.from} ~ ${status.to}`), ` · ${fmt(status.count)}건 · ${status.scope}`), h("div", {}, `기준 데이터셋 해시 ${status.hash.slice(0, 12)}… · ${status.thresholdVersion} · 로드 ${status.loadedAt.slice(0, 16).replace("T", " ")}`));
  if (status.banner) { $("#banner").hidden = false; $("#banner").textContent = status.banner; }
  $("#foot").textContent = `${status.notice} · ${status.scope}`;
  $("#wm").textContent = `대외비 · ${status.notice}`;
  $("#btn-quit").addEventListener("click", async () => { if (confirm("프로그램을 종료할까요?")) { await api("/api/shutdown", { post: true }).catch(() => {}); fill(document.body, h("p", { style: "padding:40px" }, "종료되었습니다. 이 창을 닫아도 됩니다.")); } });
  $("#btn-key").addEventListener("click", async () => {
    const s = await api("/api/settings");
    const input = h("input", { type: "password", autocomplete: "off", style: "width:100%", placeholder: "공공데이터포털 인증키(Encoding 또는 Decoding)" });
    const msg = h("p", { class: "small" }, s.keyConfigured ? "키가 이미 저장되어 있습니다(값은 화면에 표시하지 않습니다). 새로 입력하면 교체됩니다." : "키는 이 PC의 .env 파일에만 저장되고 브라우저로 다시 내려오지 않습니다.");
    const dlg = h("dialog", {}, h("h2", {}, "API 키 설정"), h("p", { class: "small" }, "인코딩/디코딩 키 모두 붙여넣을 수 있으며 앞뒤 공백·따옴표·serviceKey= 는 자동 정리됩니다."), input, msg,
      h("div", { style: "display:flex;gap:8px;margin-top:12px;justify-content:flex-end" }, h("button", { class: "ghost", onclick: () => dlg.close() }, "닫기"), h("button", { onclick: async () => { try { await api("/api/settings/key", { body: { key: input.value } }); input.value = ""; msg.textContent = "저장했습니다."; } catch (e) { msg.textContent = e.message; } } }, "저장")));
    document.body.append(dlg); dlg.addEventListener("close", () => dlg.remove()); dlg.showModal();
  });
  window.addEventListener("hashchange", route);
  await route();
}
init().catch(fail);
