// F12 광고 차단 — 인수 테스트 (PRD F12, D080~D090)
import { test, expect } from "./fixtures.mjs";

const options = async (context, extensionId, hash = "") => {
  const p = await context.newPage();
  p.on("dialog", (d) => d.accept());
  await p.goto(`chrome-extension://${extensionId}/options.html${hash}`);
  await expect(p.locator("#quota")).not.toBeEmpty();
  return p;
};

test.describe("F12 광고 차단 저장 키와 스위치 자리", () => {
  // D085: 업데이트 전 저장소에는 adblock 키가 없다. 기본값 ON 을 따른다
  test("전역값에 adblock 이 없는 저장소에서 팝업·옵션의 광고 차단 전체 기본값이 ON 이다", async ({ context, extensionId, store }) => {
    await store.set({ global: { banner: true, rightclick: false, copy: false, back: true } });
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect(popup.locator("#g-adblock")).toBeChecked();
    const p = await options(context, extensionId);
    await expect(p.locator('select[data-g="adblock"]')).toHaveValue("true");
  });

  // D089: 다섯 줄 중 맨 위
  test("팝업 스위치 다섯 줄 중 맨 위가 광고 차단이고, 옵션 표 첫 열이 광고다", async ({ context, extensionId, store }) => {
    await store.set({ "s:a.test": { banner: false } });
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect(popup.locator("#rows .row")).toHaveCount(5);
    await expect(popup.locator("#rows .row .n").first()).toHaveText("광고 차단");
    const p = await options(context, extensionId, "#a.test");
    await expect(p.locator("#gbody td:first-child").first()).toHaveText("광고 차단");
    await expect(p.locator("#shead th").nth(1)).toHaveText("광고");
  });

  // R§4 T6: 빈 항목 판정·복구 화이트리스트에 새 키가 있어야 설정이 사라지지 않는다
  test("광고 차단만 OFF 인 사이트는 파일로 저장·초기화·복구 뒤에도 OFF 이고 설정 바꿈 점이 붙는다", async ({ context, extensionId, store }) => {
    await store.set({ "s:a.test": { adblock: false } });
    const p = await options(context, extensionId);
    await expect(p.locator('#siteNav a[data-host="a.test"] .p-set')).toBeAttached();
    await p.evaluate(() => {
      const click = HTMLAnchorElement.prototype.click;
      window.saved = new Promise((done) => {
        HTMLAnchorElement.prototype.click = function () {
          HTMLAnchorElement.prototype.click = click;
          fetch(this.href).then((r) => r.text()).then(done);
        };
      });
    });
    await p.click("#saveFile");
    const text = await p.evaluate(() => window.saved);
    await p.click("#reset");
    await expect.poll(async () => (await store.get())["s:a.test"]).toBeUndefined();
    await p.setInputFiles("#file", { name: "b.json", mimeType: "application/json", buffer: Buffer.from(text) });
    await expect.poll(async () => (await store.get())["s:a.test"]).toEqual({ adblock: false });
  });
});

// 광고 video 로 쓸 15초짜리 무음 WAV. 외부에 접속하지 않고 재생 길이·감기가 실제 미디어처럼 동작한다
function silentWav(sec) {
  const rate = 8000, n = rate * sec, b = Buffer.alloc(44 + n, 128);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate, 28);
  b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write("data", 36); b.writeUInt32LE(n, 40);
  return "data:audio/wav;base64," + b.toString("base64");
}
const AD = silentWav(15);

// 실제 사이트 주소를 흉내 낸 시험 페이지. 요청은 여기서 응답해 밖으로 나가지 않는다
async function sitePage(context, origin, body) {
  await context.route(`${origin}/**`, (r) => r.fulfill({ contentType: "text/html; charset=utf-8",
    body: `<!doctype html><meta charset="utf-8"><title>t</title><body>${body}</body>` }));
  const page = await context.newPage();
  await page.goto(origin + "/");
  await page.click("body");   // 소리 있는 재생을 허용받는다
  return page;
}
// 광고를 튼다. setup(v) 은 페이지 안에서 표식을 붙이고, 광고가 끝났을 때 사이트가 하는 일을 흉내 낸다
const playAd = (page, css, setup) => page.evaluate(async ([src, sel, fn]) => {
  const v = document.querySelector(sel);
  v.src = src;
  new Function("v", fn)(v);
  await v.play();
}, [AD, css, setup]);
const video = (page, css) => page.evaluate((sel) => {
  const v = document.querySelector(sel);
  return v && { muted: v.muted, ended: v.ended, t: v.currentTime, filter: getComputedStyle(v).filter };
}, css);
const badge = (page, worker) => page.bringToFront().then(() => worker.evaluate(async () => {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return chrome.action.getBadgeText({ tabId: tab.id });
}));

test.describe("F12 영상 광고 넘기기", () => {
  test("YouTube: 플레이어에 ad-showing 이 붙은 광고는 끝까지 감기고 소리 상태가 돌아오며 배지가 SKIP 이다", async ({ context, worker }) => {
    const page = await sitePage(context, "https://www.youtube.com",
      `<div id="movie_player" class="html5-video-player"><video></video></div>`);
    await playAd(page, "video", `const mp = document.getElementById("movie_player");
      v.addEventListener("ended", () => mp.classList.remove("ad-showing"));
      mp.classList.add("ad-showing");`);
    await expect.poll(() => video(page, "video").then((x) => x.ended)).toBe(true);
    await expect.poll(() => video(page, "video"), { timeout: 3000 }).toMatchObject({ muted: false, filter: "none" });
    await expect.poll(() => badge(page, worker)).toBe("SKIP");
  });

  for (const [name, origin, body, sel] of [
    ["SOOP 생방송", "https://play.sooplive.com", `<div id="videoLayer"><video id="da_video"></video></div>`, "#da_video"],
    ["SOOP 다시보기", "https://vod.sooplive.com", `<video id="adVideo"></video>`, "#adVideo"],
    ["치지직 생방송", "https://chzzk.naver.com", `<div id="preAdVideoContainer"><div><video></video></div></div>`, "#preAdVideoContainer video"],
    ["치지직 다시보기", "https://chzzk.naver.com", `<div class="webplayer-internal-core-ad-ui"><div><video></video></div></div>`, ".webplayer-internal-core-ad-ui video"],
    // Dailymotion 자체 광고 SDK. 플레이어 틀(geo.dailymotion.com) 안에서 돈다 (실기기 Q104)
    ["Dailymotion", "https://geo.dailymotion.com", `<main><div class="ad-container ad-container--background"><video class="ad-video"></video></div></main>`, "video.ad-video"]
  ]) test(`${name}: 광고 전용 video 가 끝까지 감기고 배지가 SKIP 이다`, async ({ context, worker }) => {
    const page = await sitePage(context, origin, body);
    await playAd(page, sel, `v.addEventListener("ended", () => v.remove());`);   // 사이트: 광고가 끝나면 광고 칸을 치운다
    await expect(page.locator(sel)).toHaveCount(0);
    await expect.poll(() => badge(page, worker)).toBe("SKIP");
  });

  test("Google IMA: title=Advertisement 광고 video 는 어느 사이트에서나 끝까지 감기고, 넘긴 뒤 페이지에 흔적이 없다", async ({ open, worker }) => {
    const page = await open(`<div id="ad-container"><video title="Advertisement"></video></div>`);
    await page.click("body");
    await playAd(page, "video", "");
    await expect.poll(() => video(page, "video").then((x) => x.ended)).toBe(true);
    await expect.poll(() => badge(page, worker)).toBe("SKIP");
    // D013: 진단·선택기를 쓰지 않는 동안 확장이 넣은 요소·속성·<style> 이 없다 (F10 흔적 검사)
    expect(await page.evaluate(() => [document.querySelector('[id^="__uc"], [class*="__uc"], [data-uc-why]'),
      document.querySelectorAll("style").length])).toEqual([null, 0]);
  });

  // D092: 광고 영상이 받아지지 않아 재생 이벤트가 없어도 건너뛰기 단추가 보이면 누른다 (실기기 Q104)
  const STALLED = `<div id="movie_player" class="html5-video-player ad-showing"><video></video>
    <button class="ytp-skip-ad-button" onclick="this.closest('#movie_player').classList.remove('ad-showing'); this.remove()">건너뛰기</button></div><p>본문</p>`;
  test("YouTube: 광고 영상이 멈춰 있어도 보이는 건너뛰기 단추를 눌러 넘기고 배지가 SKIP 이다", async ({ context, worker }) => {
    const page = await sitePage(context, "https://www.youtube.com", STALLED);
    await expect(page.locator("#movie_player")).not.toHaveClass(/ad-showing/);
    await expect(page.locator(".ytp-skip-ad-button")).toHaveCount(0);
    await expect.poll(() => badge(page, worker)).toBe("SKIP");
  });

  test("이 사이트 광고 차단 OFF 이거나 다른 사이트면 건너뛰기 단추를 누르지 않는다", async ({ context, store, open }) => {
    await store.set({ "s:www.youtube.com": { adblock: false } });
    const yt = await sitePage(context, "https://www.youtube.com", STALLED);
    const other = await open(STALLED);
    await yt.waitForTimeout(1500);
    await expect(yt.locator(".ytp-skip-ad-button")).toHaveCount(1);
    await expect(other.locator(".ytp-skip-ad-button")).toHaveCount(1);
  });

  // D086: 진단 모드에서도 영상 광고는 넘긴다
  test("진단 모드가 켜져 있어도 영상 광고는 끝까지 감긴다", async ({ open, diag, worker }) => {
    const page = await open(`<video title="Advertisement"></video><p>본문</p>`);
    await diag(page, true);
    await page.click("p");
    await playAd(page, "video", "");
    await expect.poll(() => video(page, "video").then((x) => x.ended)).toBe(true);
    await expect.poll(() => badge(page, worker)).toBe("SKIP");
  });

  // D087: 감기가 막히면 1초 뒤 음소거·가림을 풀고 광고를 그대로 둔다
  test("감기가 안 먹는 광고는 그동안 소리가 꺼지고 가려졌다가 1초 뒤 풀린다", async ({ open }) => {
    const page = await open(`<video title="Advertisement"></video>`);
    await page.click("body");
    await playAd(page, "video", `v.addEventListener("seeking", () => { if (v.currentTime > 1) v.currentTime = 0.2; });`);
    await expect.poll(() => video(page, "video")).toMatchObject({ muted: true, filter: "brightness(0)" });
    await expect.poll(() => video(page, "video"), { timeout: 3000 }).toMatchObject({ muted: false, filter: "none", ended: false });
    expect((await video(page, "video")).t).toBeLessThan(5);
  });

  for (const [name, body, stored] of [
    ["이 사이트 광고 차단 OFF 면 광고 video 를 건드리지 않는다", `<video title="Advertisement"></video>`, { "s:uc.test": { adblock: false } }],
    ["표식이 없는 일반 video 는 건드리지 않는다", `<video></video>`, {}],
    ["다른 사이트의 표식(치지직 광고 칸)은 이 사이트에서 쓰지 않는다", `<div id="preAdVideoContainer"><video></video></div>`, {}]
  ]) test(name, async ({ open, store }) => {
    await store.set(stored);
    const page = await open(body);
    await page.click("body");
    await playAd(page, "video", "");
    await page.waitForTimeout(1500);
    const v = await video(page, "video");
    expect(v).toMatchObject({ muted: false, ended: false, filter: "none" });
    expect(v.t).toBeLessThan(5);
  });
});

// D105·D107~D111: 사이트별 표식이 없는 자체 제작 플레이어. 스킵 단추 글자와 가까운 틀로 광고를 알아본다
const layer = (btn, inner = `<div class="ad-body"><video></video></div>`) =>
  `<div class="player"><video class="main"></video><div class="ad-layer">${inner}${btn}</div></div><p>본문</p>`;
const untouched = async (page, css) => {
  await page.waitForTimeout(1500);
  const v = await video(page, css);
  expect(v).toMatchObject({ muted: false, ended: false, filter: "none" });
  expect(v.t).toBeLessThan(5);
};

test.describe("F12 공용 스킵 단추 판정", () => {
  for (const btn of [`<button>5초 후 스킵</button>`, `<button>Skip Ad</button>`, `<div role="button">5초 후 건너뛰기</div>`, `<button>광고 스킵 가능</button>`])
  test(`${btn} 가 있는 틀의 광고 video 는 끝까지 감기고 배지가 SKIP, 팝업이 1건이다`, async ({ context, extensionId, open, worker }) => {
    const page = await open(layer(btn));
    await page.click("p");
    await playAd(page, ".ad-body video", "");
    await expect.poll(() => video(page, ".ad-body video").then((x) => x.ended)).toBe(true);
    await expect.poll(() => video(page, ".ad-body video"), { timeout: 3000 }).toMatchObject({ muted: false, filter: "none" });
    await expect.poll(() => badge(page, worker)).toBe("SKIP");
    const popup = await popupFor(context, extensionId, page, worker);
    await expect(popup.locator("#adline")).toHaveText("넘긴 영상 광고 1건 · 숨긴 화면 광고 0건");
  });

  // D111: 광고 틀이 본 영상과 같은 칸에 붙는 구조. 단추에서 처음 video 를 품은 조상은 광고 틀이다
  test("본 영상과 한 칸에 있는 광고 틀에서는 광고 video 만 넘어가고 본 영상은 그대로다", async ({ open }) => {
    const page = await open(layer(`<button>5초 후 스킵</button>`));
    await page.click("p");
    await playAd(page, ".ad-body video", "");
    await expect.poll(() => video(page, ".ad-body video").then((x) => x.ended)).toBe(true);
    await playAd(page, "video.main", "");
    await untouched(page, "video.main");
  });

  for (const [name, body, stored] of [
    ['"인트로 건너뛰기" 단추는 광고 표식이 아니다', layer(`<button>인트로 건너뛰기</button>`), {}],
    ['단독 "스킵" 단추는 광고 표식이 아니다', layer(`<button>스킵</button>`), {}],
    ["처음 video 를 품은 조상 안에 video 가 2개면 둘 다 건드리지 않는다",
      layer(`<button>5초 후 스킵</button>`, `<div class="ad-body"><video></video></div><video class="other"></video>`), {}],
    ["숨은 단추는 보지 않는다", layer(`<button style="display:none">5초 후 스킵</button>`), {}],
    ["video 와 4단계 이상 떨어진 단추는 보지 않는다", layer(`<div><div><div><button>5초 후 스킵</button></div></div></div>`), {}],
    ["이 사이트 광고 차단 OFF 면 건드리지 않는다", layer(`<button>5초 후 스킵</button>`), { "s:uc.test": { adblock: false } }]
  ]) test(name, async ({ open, store }) => {
    await store.set(stored);
    const page = await open(body);
    await page.click("p");
    await playAd(page, ".ad-body video", "");
    await untouched(page, ".ad-body video");
  });

  // D112: 틀에 "광고" 글자가 보이면 숫자 카운트다운·단독 문구 단추도 광고 단추다
  for (const btn of [`<span>광고</span><button>5초</button>`, `<span>광고</span><button>건너뛰기</button>`])
  test(`${btn} 가 있는 틀의 광고 video 는 끝까지 감긴다`, async ({ open }) => {
    const page = await open(layer(btn));
    await page.click("p");
    await playAd(page, ".ad-body video", "");
    await expect.poll(() => video(page, ".ad-body video").then((x) => x.ended)).toBe(true);
  });

  for (const btn of [`<button>5초</button>`, `<button>건너뛰기</button>`, `<span style="display:none">광고</span><button>5초</button>`])
  test(`광고 글자가 보이지 않는 틀의 ${btn} 단추는 광고 표식이 아니다`, async ({ open }) => {
    const page = await open(layer(btn));
    await page.click("p");
    await playAd(page, ".ad-body video", "");
    await untouched(page, ".ad-body video");
  });

  // 재생 중에는 단추 탐색을 1초에 한 번만 한다. 재생이 시작된 뒤에 나타난 단추도 잡는다
  test("재생이 시작된 뒤 나타난 스킵 단추로도 광고 video 가 끝까지 감긴다", async ({ open }) => {
    const page = await open(layer(""));
    await page.click("p");
    await playAd(page, ".ad-body video", "");
    await page.waitForTimeout(300);
    await page.evaluate(() => document.querySelector(".ad-layer").insertAdjacentHTML("beforeend", "<button>5초 후 스킵</button>"));
    await expect.poll(() => video(page, ".ad-body video").then((x) => x.ended), { timeout: 3000 }).toBe(true);
  });

  // D087·D109: 감기가 막히면 1초 뒤 풀고 그대로 둔다. 단추는 누르지 않는다
  test("공용 판정에 걸린 광고인데 감기가 먹지 않으면 1초 뒤 음소거·가림이 풀리고 단추는 눌리지 않는다", async ({ open }) => {
    const page = await open(layer(`<button onclick="this.dataset.hit = 1">5초 후 스킵</button>`));
    await page.click("p");
    await playAd(page, ".ad-body video", `v.addEventListener("seeking", () => { if (v.currentTime > 1) v.currentTime = 0.2; });`);
    await expect.poll(() => video(page, ".ad-body video")).toMatchObject({ muted: true, filter: "brightness(0)" });
    await expect.poll(() => video(page, ".ad-body video"), { timeout: 3000 }).toMatchObject({ muted: false, filter: "none", ended: false });
    expect(await page.locator(".ad-layer button").getAttribute("data-hit")).toBeNull();
  });
});

// D116: 영상 앞에서 재생을 막는 광고 대기 단추. 막힌 동안은 기다리고 풀리면 곧바로 누른다. 본 영상이라 감지 않는다
const gate = (btn) => `<div class="player"><video class="main"></video><div class="gate">${btn}</div></div><p>본문</p>`;
const gateBtn = (text, disabled = true) =>
  `<button ${disabled ? "disabled" : ""} onclick="this.dataset.hit = 1; this.parentElement.hidden = true">${text}</button>`;
const hit = (page, css) => page.locator(css).getAttribute("data-hit");

test.describe("F12 광고 대기 단추", () => {
  test('막힌 "5초뒤 광고 SKIP" 단추는 누르지 않고, 풀려 "광고 SKIP ▶" 가 되면 곧바로 눌러 광고 틀이 사라지고 영상은 감기지 않으며 배지가 SKIP 이다', async ({ open, worker }) => {
    const page = await open(gate(gateBtn("5초뒤 광고 SKIP")));
    await page.waitForTimeout(1200);
    expect(await hit(page, ".gate button")).toBeNull();
    await page.evaluate(() => { const b = document.querySelector(".gate button"); b.disabled = false; b.textContent = "광고 SKIP ▶"; });
    await expect.poll(() => hit(page, ".gate button")).toBe("1");
    await expect(page.locator(".gate")).toBeHidden();
    expect(await video(page, "video.main")).toMatchObject({ t: 0, muted: false, ended: false });
    await expect.poll(() => badge(page, worker)).toBe("SKIP");
  });

  test('처음부터 막히지 않은 "광고 SKIP ▶" 단추는 곧바로 누른다', async ({ open }) => {
    const page = await open(gate(gateBtn("광고 SKIP ▶", false)));
    await expect.poll(() => hit(page, ".gate button")).toBe("1");
  });

  for (const [name, body, stored] of [
    ["같은 글자의 링크는 누르지 않는다", gate(`<a href="#x" onclick="this.dataset.hit = 1">광고 SKIP</a>`), {}],
    ['"인트로 건너뛰기" 단추는 누르지 않는다', gate(gateBtn("인트로 건너뛰기", false)), {}],
    ["이 사이트 광고 차단 OFF 면 누르지 않는다", gate(gateBtn("광고 SKIP ▶", false)), { "s:uc.test": { adblock: false } }]
  ]) test(name, async ({ open, store }) => {
    await store.set(stored);
    const page = await open(body);
    await page.waitForTimeout(1200);
    expect(await hit(page, ".gate > *")).toBeNull();
  });

  test("틀 안의 video 가 재생 중이면 누르지 않는다", async ({ open }) => {
    const page = await open(gate(""));
    await page.click("p");
    await playAd(page, "video.main", "");
    await page.evaluate((b) => document.querySelector(".gate").insertAdjacentHTML("beforeend", b), gateBtn("광고 SKIP", false));
    await page.waitForTimeout(1200);
    expect(await hit(page, ".gate button")).toBeNull();
    expect((await video(page, "video.main")).ended).toBe(false);
  });
});

// D113: 재생 단추가 새 탭 광고를 열고 곧바로 플레이어 광고를 트는 형태. 광고를 넘길 때 그 탭이 직전 10초 안에 연 탭을 닫는다 (D118)
test.describe("F12 광고와 함께 열린 새 탭", () => {
  const start = async ({ context, open, serve }, wait = 0) => {
    await serve({ "/pop": `<!doctype html><title>pop</title><p>새 탭</p>` });
    const page = await open(layer(`<button>5초 후 스킵</button>`) +
      `<button id="go" onclick="window.open('/pop', '_blank', 'noopener')">재생</button>`);
    const popped = context.waitForEvent("page");
    await page.click("#go");
    const pop = await popped;
    await page.bringToFront();
    if (wait) await page.waitForTimeout(wait);
    await playAd(page, ".ad-body video", "");
    return { page, pop };
  };

  test("광고를 넘기면 재생 단추가 연 새 탭이 닫힌다", async ({ context, open, serve }) => {
    const { page, pop } = await start({ context, open, serve });
    await expect.poll(() => video(page, ".ad-body video").then((x) => x.ended)).toBe(true);
    await expect.poll(() => pop.isClosed()).toBe(true);
  });

  // 느린 망에서 광고 영상이 늦게 와도 닫는다 (D118)
  test("새 탭을 연 뒤 4초 뒤에 나온 광고를 넘겨도 그 탭이 닫힌다", async ({ context, open, serve }) => {
    const { pop } = await start({ context, open, serve }, 4000);
    await expect.poll(() => pop.isClosed()).toBe(true);
  });

  for (const [name, wait, stored] of [
    ["새 탭을 연 뒤 10초가 지나 나온 광고를 넘겨도 그 탭은 남는다", 10500, {}],
    ["이 사이트 광고 차단 OFF 면 새 탭이 남는다", 0, { "s:uc.test": { adblock: false } }]
  ]) test(name, async ({ context, open, serve, store }) => {
    await store.set(stored);
    const { page, pop } = await start({ context, open, serve }, wait);
    await page.waitForTimeout(1500);
    expect(pop.isClosed()).toBe(false);
  });

  // Ctrl+클릭처럼 뒤에 연 탭은 사용자가 연 것이다. 광고 탭은 앞으로 열린다
  test("광고 직전에 Ctrl+클릭으로 뒤에 연 새 탭은 닫지 않는다", async ({ context, open, serve }) => {
    await serve({ "/pop": `<!doctype html><title>pop</title><p>새 탭</p>` });
    const page = await open(layer(`<button>5초 후 스킵</button>`) + `<a id="go" href="/pop">기사</a>`);
    await page.click("p");
    const popped = context.waitForEvent("page");
    await page.click("#go", { modifiers: ["ControlOrMeta"] });
    const pop = await popped;
    await playAd(page, ".ad-body video", "");
    await expect.poll(() => video(page, ".ad-body video").then((x) => x.ended)).toBe(true);
    await page.waitForTimeout(500);
    expect(pop.isClosed()).toBe(false);
  });
});

// D120: 재생 단추가 보이지 않는 링크를 만들어 스크립트로 눌러 광고 탭을 여는 형태. 그 클릭을 취소한다
test.describe("F12 광고 탭 열기 막기", () => {
  const hidden = `<button id="go" onclick="const a = document.createElement('a'); a.href = '/pop'; a.target = '_blank';
    a.rel = 'noreferrer'; document.body.appendChild(a); a.click(); a.remove()">재생</button>`;
  // 페이지를 열고 target 을 누른 뒤 새로 생긴 탭 수
  const tabs = async ({ context, serve, open }, body, target) => {
    await serve({ "/pop": `<!doctype html><title>pop</title><p>새 탭</p>` });
    const page = await open(body);
    const before = context.pages().length;
    await page.click(target);
    await page.waitForTimeout(800);
    return context.pages().length - before;
  };
  const visible = `<a id="v" href="/pop" target="_blank">기사</a>` +
    `<button id="go2" onclick="document.getElementById('v').click()">열기</button>`;

  test("스크립트가 누른 보이지 않는 새 탭 링크는 열리지 않는다", async ({ context, serve, open }) => {
    expect(await tabs({ context, serve, open }, hidden, "#go")).toBe(0);
  });

  test("이 사이트 광고 차단 OFF 면 열린다", async ({ context, serve, open, store }) => {
    await store.set({ "s:uc.test": { adblock: false } });
    expect(await tabs({ context, serve, open }, hidden, "#go")).toBe(1);
  });

  for (const [name, target] of [["사람이 누른 보이는 새 탭 링크는 열린다", "#v"], ["스크립트가 누른 보이는 새 탭 링크도 열린다", "#go2"]]) {
    test(name, async ({ context, serve, open }) => { expect(await tabs({ context, serve, open }, visible, target)).toBe(1); });
  }
});

// 팝업을 탭으로 열고 대상 탭을 넣어 다시 그린다 (f8 popupFor 와 같은 방법)
async function popupFor(context, extensionId, page, worker) {
  await page.bringToFront();
  const id = await worker.evaluate(async () =>
    (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0].id);
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect(popup.locator("#rows .row")).toHaveCount(5);
  await popup.evaluate(async ([t, h]) => {
    /* eslint-disable no-undef */
    tabId = t; host = h;
    paint(await read());
    await showCount();
    /* eslint-enable no-undef */
  }, [id, new URL(page.url()).hostname]);
  return popup;
}

// D088: 팝업에 이 페이지(최상위 프레임)에서 넘긴 영상 광고와 숨긴 화면 광고 건수
test.describe("F12 팝업 건수", () => {
  test("영상 광고 1건을 넘긴 뒤 팝업에 넘긴 영상 광고 1건이 보인다", async ({ context, extensionId, worker, open }) => {
    const page = await open(`<video title="Advertisement"></video>`);
    await page.click("body");
    await playAd(page, "video", "");
    await expect.poll(() => badge(page, worker)).toBe("SKIP");
    const popup = await popupFor(context, extensionId, page, worker);
    await expect(popup.locator("#adline")).toHaveText("넘긴 영상 광고 1건 · 숨긴 화면 광고 0건");
  });

  test("화면 광고가 있는 페이지는 숨긴 화면 광고 건수가 보인다", async ({ context, extensionId, worker }) => {
    const page = await sitePage(context, "https://play.sooplive.com", `<div id="chat_ad">광고</div><p>본문</p>`);
    const popup = await popupFor(context, extensionId, page, worker);
    await expect(popup.locator("#adline")).toHaveText("넘긴 영상 광고 0건 · 숨긴 화면 광고 1건");
  });

  test("둘 다 0건이거나 이 사이트 광고 차단 OFF 면 줄이 보이지 않는다", async ({ context, extensionId, worker, open, store }) => {
    const page = await open(`<p>본문</p>`);
    const popup = await popupFor(context, extensionId, page, worker);
    await expect(popup.locator("#count")).not.toHaveText("-");
    await expect(popup.locator("#adline")).toBeHidden();

    await store.set({ "s:play.sooplive.com": { adblock: false } });
    const soop = await sitePage(context, "https://play.sooplive.com", `<div id="chat_ad">광고</div><p>본문</p>`);
    const popup2 = await popupFor(context, extensionId, soop, worker);
    await expect(popup2.locator("#count")).not.toHaveText("-");
    await expect(popup2.locator("#adline")).toBeHidden();
  });

  // 진단 모드에서는 화면 광고를 숨기지 않으므로 "숨긴" 건수에 넣지 않는다 (D086)
  test("진단 모드에서는 숨긴 화면 광고 건수를 세지 않는다", async ({ context, extensionId, worker, diag }) => {
    const page = await sitePage(context, "https://play.sooplive.com", `<div id="chat_ad">광고</div><p>본문</p>`);
    await diag(page, true);
    const popup = await popupFor(context, extensionId, page, worker);
    await expect(popup.locator("#legend")).toBeVisible();
    await expect(popup.locator("#adline")).toBeHidden();
  });
});

// D084: 관찰한 사이트별 화면 광고 선택자 (AD_RESEARCH §7)
const SCREEN = [
  ["YouTube", "https://www.youtube.com", `<div id="player-ads">광고</div><ytd-in-feed-ad-layout-renderer>광고</ytd-in-feed-ad-layout-renderer>`,
    ["#player-ads", "ytd-in-feed-ad-layout-renderer"]],
  ["SOOP", "https://play.sooplive.com", `<div id="chat_ad">광고</div>`, ["#chat_ad"]],
  ["치지직", "https://chzzk.naver.com", `<div id="live_rs_banner">광고</div><div id="live_end_banner">광고</div><div id="vod_end_banner">광고</div>`,
    ["#live_rs_banner", "#live_end_banner", "#vod_end_banner"]]
];

test.describe("F12 화면 광고", () => {
  for (const [name, origin, ads, sels] of SCREEN) test(`${name}: 화면 광고 선택자에 맞는 요소가 숨고 본문은 보인다`, async ({ context }) => {
    const page = await sitePage(context, origin, `${ads}<p id="p">본문</p>`);
    for (const s of sels) await expect(page.locator(s)).toBeHidden();
    await expect(page.locator("#p")).toBeVisible();
  });

  test("이 사이트 광고 차단 OFF 면 화면 광고가 보인다", async ({ context, store }) => {
    await store.set({ "s:www.youtube.com": { adblock: false } });
    const page = await sitePage(context, "https://www.youtube.com", `<div id="player-ads">광고</div>`);
    await page.waitForTimeout(500);
    await expect(page.locator("#player-ads")).toBeVisible();
  });

  test("다른 사이트의 화면 광고 선택자는 이 사이트에서 쓰지 않는다", async ({ open }) => {
    const page = await open(`<div id="player-ads">본문 상자</div><div id="chat_ad">채팅</div>`);
    await page.waitForTimeout(500);
    await expect(page.locator("#player-ads")).toBeVisible();
    await expect(page.locator("#chat_ad")).toBeVisible();
  });

  // D086: 진단 모드에서는 숨기지 않고 기본 규칙과 같은 빨간 점선과 배지로 표시만 한다
  test("진단 모드에서는 화면 광고가 숨지 않고 빨간 점선과 '광고 차단' 배지로 보인다", async ({ context, diag }) => {
    const page = await sitePage(context, "https://chzzk.naver.com", `<div id="live_rs_banner" style="height:50px">광고</div><p>본문</p>`);
    await diag(page, true);
    const ad = page.locator("#live_rs_banner");
    await expect(ad).toBeVisible();
    await expect(ad).toHaveCSS("outline-style", "dashed");
    await expect(ad).toHaveCSS("outline-color", "rgb(231, 76, 60)");
    await expect(ad).toHaveAttribute("data-uc-why", /^광고 차단 · /);
  });
});
