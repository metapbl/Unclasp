// F11 화면 — 재구성 전 지금 화면의 조작·다크 모드·접근성 고정 (특성 테스트, D022)
import { pathToFileURL } from "node:url";
import { test, expect } from "./fixtures.mjs";

// 광고 차단이 맨 위에 더해졌다 (D089)
const FEATURES = ["광고 차단", "배너 숨기기", "우클릭 방지 해제", "복사 방지 해제", "백스페이스 뒤로가기"];

// 배경의 상대 명도(0~1). body 가 투명하면 html, 둘 다 투명하면 흰 캔버스로 본다
const bgLuminance = (page) => page.evaluate(() => {
  const parse = (c) => c.match(/[\d.]+/g).map(Number);
  let rgba = [255, 255, 255, 1];
  for (const el of [document.body, document.documentElement]) {
    const v = parse(getComputedStyle(el).backgroundColor);
    if (v[3] !== 0) { rgba = v; break; }
  }
  const lin = (x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin(rgba[0]) + 0.7152 * lin(rgba[1]) + 0.0722 * lin(rgba[2]);
});

// 글자색과 그 뒤 바탕색의 대비. 바탕은 자신부터 위로 올라가며 처음 칠해진 것 (D072)
const contrastOf = (loc) => loc.evaluate((el) => {
  const parse = (c) => c.match(/[\d.]+/g).map(Number);
  const lum = ([r, g, b]) => [r, g, b].map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; })
    .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  let bg = [255, 255, 255];
  for (let e = el; e; e = e.parentElement) {
    const v = parse(getComputedStyle(e).backgroundColor);
    if (v[3] !== 0) { bg = v; break; }
  }
  const [a, b] = [lum(parse(getComputedStyle(el).color)), lum(bg)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
});

test.describe("F11 접근성 손질 (D072)", () => {
  test("밝은 테마: 범례 이름·강조색 글자·제외 단어 대비 4.5:1 이상", async ({ context, extensionId }) => {
    const popup = await context.newPage();
    await popup.emulateMedia({ colorScheme: "light" });
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await popup.evaluate(() => {
      document.getElementById("legend").style.display = "block";
      document.getElementById("sels").innerHTML = `<div class="s"><span class="badge ok">숨김 1</span></div>`;
      document.getElementById("msg").textContent = "시험";
    });
    for (const sel of [".lg .t", ".badge.ok"])
      for (const el of await popup.locator(sel).all()) expect(await contrastOf(el), sel).toBeGreaterThanOrEqual(4.5);

    const p = await context.newPage();
    await p.emulateMedia({ colorScheme: "light" });
    await p.goto(`chrome-extension://${extensionId}/options.html`);
    await p.evaluate(() => {
      document.getElementById("textbox").innerHTML = `<div><ul class="sel"><li><span class="xword">광고문의</span></li></ul></div>`;
      document.getElementById("msg").textContent = "시험";
    });
    for (const sel of ["button.primary", ".xword", "#msg"])
      for (const el of await p.locator(sel).all()) expect(await contrastOf(el), sel).toBeGreaterThanOrEqual(4.5);
  });

  test("알림은 status 이고 팝업 숨긴 항목 ✕ 의 이름은 \"이 규칙 삭제\" 다", async ({ context, extensionId, worker, open, store }) => {
    await store.set({ "s:uc.test": { selectors: ["#a"] } });
    const page = await open(`<p id="a">가</p>`);
    await page.bringToFront();
    const id = await worker.evaluate(async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0].id);
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    // eslint-disable-next-line no-undef
    await popup.evaluate(async (t) => { tabId = t; host = "uc.test"; await showCount(); }, id);
    await expect(popup.getByRole("button", { name: "이 규칙 삭제" })).toHaveCount(1);
    await expect(popup.locator("#msg")).toHaveAttribute("role", "status");

    const p = await context.newPage();
    await p.goto(`chrome-extension://${extensionId}/options.html`);
    await expect(p.locator("#msg")).toHaveAttribute("role", "status");
  });

  test("옵션 추가 입력칸은 키보드 포커스에 2px 외곽선이 보인다", async ({ context, extensionId }) => {
    const p = await context.newPage();
    await p.goto(`chrome-extension://${extensionId}/options.html`);
    // 글자 입력칸은 Chromium 에서 늘 :focus-visible 이다
    const el = p.locator("#sHost");
    await el.focus();
    const o = await el.evaluate((e) => { const s = getComputedStyle(e); return [s.outlineStyle, s.outlineWidth]; });
    expect(o).toEqual(["solid", "2px"]);
  });

  // 글자 노드를 직접 가진 요소 중 12px 보다 작은 것 (D073)
  const smallText = (page) => page.evaluate(() => [...document.querySelectorAll("body *")]
    .filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()))
    .filter((e) => parseFloat(getComputedStyle(e).fontSize) < 12)
    .map((e) => `${e.tagName.toLowerCase()}${e.id ? "#" + e.id : ""}.${e.className} ${getComputedStyle(e).fontSize}`));

  test("팝업·옵션의 글자는 모두 12px 이상", async ({ context, extensionId }) => {
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect(popup.locator("#rows .row")).toHaveCount(5);
    await popup.evaluate(() => {
      document.getElementById("legend").style.display = "block";
      document.getElementById("selhead").style.display = "block";
      document.getElementById("sels").innerHTML =
        `<div class="s"><span class="t">.ad</span><span class="badge ok">숨김 1</span><button class="x">✕</button></div>`;
      document.querySelector(".ov").textContent = "↺";
      document.getElementById("msg").textContent = "시험";
    });
    expect(await smallText(popup)).toEqual([]);

    const p = await context.newPage();
    await p.goto(`chrome-extension://${extensionId}/options.html`);
    await expect(p.locator("#gbody select")).toHaveCount(5);
    expect(await smallText(p)).toEqual([]);
  });

  for (const scheme of ["light", "dark"])
    test(`${scheme}: 꺼진 스위치 바탕은 화면 바탕과 3:1 이상`, async ({ context, extensionId }) => {
      const popup = await context.newPage();
      await popup.emulateMedia({ colorScheme: scheme });
      await popup.goto(`chrome-extension://${extensionId}/popup.html`);
      const ratio = await popup.locator("#diag + .track").evaluate((t) => {
        const parse = (c) => c.match(/[\d.]+/g).map(Number);
        const lum = ([r, g, b]) => [r, g, b].map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; })
          .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
        const [a, b] = [lum(parse(getComputedStyle(t).backgroundColor)), lum(parse(getComputedStyle(document.body).backgroundColor))]
          .sort((x, y) => y - x);
        return (a + 0.05) / (b + 0.05);
      });
      expect(ratio).toBeGreaterThanOrEqual(3);
    });
});

test.describe("F11 화면", () => {
  test("팝업: 스위치 5×2·진단·골라 숨기기·초기화·전체 설정이 있다", async ({ context, extensionId }) => {
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect(popup.locator("#rows .row")).toHaveCount(5);
    for (const k of ["adblock", "banner", "rightclick", "copy", "back"]) {
      await expect(popup.locator(`#g-${k}`)).toHaveAttribute("type", "checkbox");
      await expect(popup.locator(`#s-${k}`)).toHaveAttribute("type", "checkbox");
    }
    await expect(popup.locator("#rows .row .n")).toHaveText(FEATURES);
    await expect(popup.locator("#diag")).toHaveAttribute("type", "checkbox");
    await expect(popup.getByRole("checkbox", { name: "골라 숨기기" })).toHaveAttribute("id", "pick");
    await expect(popup.locator("#reset")).toHaveText("사이트 초기화");
    await expect(popup.locator("#opts")).toHaveText("전체 설정");
  });

  test("옵션: 카드 7개와 각 기능의 조작이 있다", async ({ context, extensionId }) => {
    const p = await context.newPage();
    await p.goto(`chrome-extension://${extensionId}/options.html`);
    await expect(p.locator("section.card h2")).toHaveText([
      "전체 기본값", /^사이트 목록/, "내가 숨긴 항목", "기본 규칙 예외", "텍스트 규칙", "백업과 복구", "초기화"]);
    for (const id of ["#gbody", "#siteForm", "#selForm", "#exForm", "#textForm", "#tMode",
      "#saveFile", "#loadFile", "#clearSites", "#reset"]) await expect(p.locator(id)).toBeAttached();
    await expect(p.locator("#gbody select")).toHaveCount(5);
    await expect(p.locator("#gbody td:first-child")).toHaveText(FEATURES);
  });

  for (const width of [900, 600]) test(`옵션: 창 폭 ${width}px 에서 사이트 표의 호스트 칸이 140px 이상이고 페이지에 가로 스크롤이 없다`, async ({ context, extensionId, store }) => {
    await store.set({ "s:long-host-name.example.com": { banner: false } });
    const p = await context.newPage();
    await p.setViewportSize({ width, height: 800 });
    // 사이트 표의 줄은 사이트를 고른 보기에서만 보인다 (D075)
    await p.goto(`chrome-extension://${extensionId}/options.html#long-host-name.example.com`);
    const host = p.locator("#sbody td.host");
    await expect(host).toHaveCount(1);
    expect((await host.boundingBox()).width).toBeGreaterThanOrEqual(140);
    expect(await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });

  test("옵션: 창 폭 733px 에서 스크롤해도 사이트 목록이 본문과 겹치지 않고 높이가 화면의 40% 이하다", async ({ context, extensionId, store }) => {
    await store.set(Object.fromEntries(Array.from({ length: 27 }, (_, i) => [`s:host${i}.example.com`, { banner: false }])));
    const p = await context.newPage();
    await p.setViewportSize({ width: 733, height: 1100 });
    await p.goto(`chrome-extension://${extensionId}/options.html`);
    await expect(p.locator("#siteNav a[data-host]")).toHaveCount(27);
    await p.evaluate(() => window.scrollTo(0, 400));
    const nav = await p.locator("#siteNav").boundingBox();
    const main = await p.locator("main").boundingBox();
    expect(nav.y + nav.height).toBeLessThanOrEqual(main.y);
    expect(nav.height).toBeLessThanOrEqual(1100 * 0.4);
  });

  test("선택기: 안내줄에 조작키가 모두 적혀 있다", async ({ open, diag, worker }) => {
    const page = await open(`<div id="a" style="min-height:40px">a</div>`);
    await diag(page, true);
    await page.waitForTimeout(300);
    const ok = await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      return (await chrome.tabs.sendMessage(tab.id, { type: "PICK_START" }, { frameId: 0 })).ok;
    });
    expect(ok).toBe(true);
    const guide = page.locator("#__uc_guide");
    for (const key of ["클릭·Enter", "e 예외 모드", "↑↓ 부모·자식", "Tab 겹친 요소", "Ctrl+Z 되돌리기", "ESC 종료"])
      await expect(guide).toContainText(key);
  });

  test("옵션: OS 다크 모드면 배경 명도 20% 이하", async ({ context, extensionId }) => {
    const p = await context.newPage();
    await p.emulateMedia({ colorScheme: "dark" });
    await p.goto(`chrome-extension://${extensionId}/options.html`);
    expect(await bgLuminance(p)).toBeLessThanOrEqual(0.2);
  });

  test("팝업: OS 다크 모드면 배경 명도 20% 이하", async ({ context, extensionId }) => {
    const popup = await context.newPage();
    await popup.emulateMedia({ colorScheme: "dark" });
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    expect(await bgLuminance(popup)).toBeLessThanOrEqual(0.2);
  });

  test("팝업: 스위치마다 기능 이름과 checked 상태가 있다", async ({ context, extensionId }) => {
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect(popup.locator("#rows .row")).toHaveCount(5);
    const role = /^(switch|checkbox)$/;
    for (const name of [...FEATURES, "진단 모드", "골라 숨기기"]) {
      const sw = popup.getByRole("switch", { name }).or(popup.getByRole("checkbox", { name }));
      await expect(sw).toHaveCount(FEATURES.includes(name) ? 2 : 1, { timeout: 1000 });
      for (const el of await sw.all())
        expect(await el.evaluate((e) => e.getAttribute("role") || e.type)).toMatch(role);
    }
  });
});

test.describe("F11 Arche 테마 (D121)", () => {
  const startPicker = (worker) => worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    return (await chrome.tabs.sendMessage(tab.id, { type: "PICK_START" }, { frameId: 0 })).ok;
  });

  // 확장 페이지에서는 forcedColors 흉내가 미디어 쿼리만 바꾸고 색을 덮어쓰지 않아 파일로 연다
  test("팝업: 고대비에서 켠·끈 스위치 트랙이 바탕과 다르다", async ({ context }) => {
    const popup = await context.newPage();
    await popup.emulateMedia({ forcedColors: "active" });
    await popup.goto(pathToFileURL("src/popup.html").href);
    const res = await popup.evaluate(() => {
      const [a, b] = document.querySelectorAll(".sw input");
      a.checked = true;
      b.checked = false;
      const t = (el) => getComputedStyle(el.nextElementSibling).backgroundColor;
      return { bg: getComputedStyle(document.body).backgroundColor, on: t(a), off: t(b) };
    });
    expect(res.on).not.toBe(res.bg);
    expect(res.off).not.toBe(res.bg);
  });

  test("선택기를 켜도 페이지의 글자·바탕·글꼴·color-scheme 이 그대로이고 테마 변수는 막대에만 있다", async ({ context, extensionId, open, worker, diag }) => {
    // 열린 팝업이 배경으로 가는 답을 가로채지 않아야 한다
    await (await context.newPage()).goto(`chrome-extension://${extensionId}/popup.html`);
    const page = await open(`<style>body{color:rgb(1,2,3);background:rgb(250,240,230);font-family:serif;color-scheme:light}</style>` +
      `<div id="a" style="min-height:40px">a</div>`);
    await page.bringToFront();
    const look = () => page.evaluate(() => {
      const cs = getComputedStyle(document.body);
      return [cs.color, cs.backgroundColor, cs.fontFamily, cs.colorScheme, cs.getPropertyValue("--arche-surface")];
    });
    await diag(page, true);
    const before = await look();
    expect(await startPicker(worker)).toBe(true);
    await expect.poll(() => page.locator("#__uc_bar").evaluate((e) => getComputedStyle(e).getPropertyValue("--arche-surface"))).not.toBe("");
    expect(await look()).toEqual(before);
    expect(before[4]).toBe("");
  });

  test("선택기를 쓰지 않으면 페이지가 만든 #__uc_pick 에 테마 변수가 없다", async ({ open }) => {
    const page = await open(`<p>본문</p>`);
    const v = await page.evaluate(() => {
      const d = document.createElement("div");
      d.id = "__uc_pick";
      document.body.appendChild(d);
      return getComputedStyle(d).getPropertyValue("--arche-surface");
    });
    expect(v).toBe("");
  });
});
