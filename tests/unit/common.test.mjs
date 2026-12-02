import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

// common.js 는 모듈이 아니라 페이지·워커에 그대로 싣는 스크립트다. 같은 방식으로 문맥에 올린다
const SRC = readFileSync("src/common.js", "utf8");
const ctx = vm.createContext({ URL });
vm.runInContext(SRC, ctx);
const { hasContent, hostFromUrl, stable, riskyRegex, isAdSkipText, isAdLabelText, isAdGateText } = ctx;

test("콘텐츠 스크립트가 다시 주입돼 두 번 읽혀도 오류가 없다", () => {
  assert.doesNotThrow(() => vm.runInContext(SRC, ctx));
});

test("hasContent: 기능 플래그는 boolean 일 때만, nb 는 true 일 때만 내용이다", () => {
  assert.equal(hasContent({ banner: false }), true);
  assert.equal(hasContent({ back: true }), true);
  assert.equal(hasContent({ adblock: false }), true);   // D080: 광고 차단 키도 내용이다 (R§4 T6)
  assert.equal(hasContent({ banner: "false" }), false);
  assert.equal(hasContent({ banner: null }), false);
  assert.equal(hasContent({ nb: true }), true);
  assert.equal(hasContent({ nb: false }), false);
});

test("hasContent: 배열은 쓸 만한 문자열이 있어야 하고, texts 는 word 가 있는 규칙이 있어야 한다", () => {
  assert.equal(hasContent({ ex: [".keep"] }), true);
  assert.equal(hasContent({ selectors: ["#a"] }), true);
  assert.equal(hasContent({ selectors: ["", "  "] }), false);
  assert.equal(hasContent({ ex: [] }), false);
  assert.equal(hasContent({ texts: [{ scope: "div", word: "광고" }] }), true);
  assert.equal(hasContent({ texts: [{ scope: "div", word: " " }, "광고", null] }), false);
});

test("hasContent: 객체가 아니거나 모르는 키만 있으면 빈 항목이다", () => {
  for (const v of [undefined, null, "s", 1, {}, { foo: 1 }]) assert.equal(hasContent(v), false, String(v));
});

test("hostFromUrl: http·https 만 호스트를 돌려준다 (R§4 T4)", () => {
  assert.equal(hostFromUrl("https://news.example.com/a?b#c"), "news.example.com");
  assert.equal(hostFromUrl("http://uc.test:8080/"), "uc.test");
  for (const u of ["chrome://extensions", "about:blank", "file:///C:/a.html", "moz-extension://x/options.html", "아무거나", "", undefined]) {
    assert.equal(hostFromUrl(u), "", String(u));
  }
});

test("stable: 객체 키 순서와 무관하고 배열 순서는 지킨다", () => {
  assert.equal(stable({ scope: "div", word: "a", not: ["x"] }), stable({ not: ["x"], word: "a", scope: "div" }));
  assert.equal(stable({ a: { y: 1, x: 2 } }), stable({ a: { x: 2, y: 1 } }));
  assert.notEqual(stable({ s: ["a", "b"] }), stable({ s: ["b", "a"] }));
  assert.equal(stable(undefined), undefined);
});

// D019: 반복 기호가 붙은 묶음 안에 다시 반복 기호가 있으면 거절한다 (PRD F2 위험 패턴 판정)
test("riskyRegex: 반복이 겹친 묶음은 위험으로 본다", () => {
  for (const s of ["(a+)+$", "(a*)*", "(\\w+\\s?)*", "(a{2,})+", "(?:a+)+", "((ab)+)*", "(a+){2,}"])
    assert.equal(riskyRegex(s), true, s);
});

test("riskyRegex: 겹치지 않은 반복, 이스케이프·문자 집합 안의 기호는 위험이 아니다", () => {
  for (const s of ["a+b+", "(ab)+", "광고|협찬", "(a|b)*", "(a+)", "(a+)?", "(a+){2}", "(a+){1,3}",
    "(\\+)+", "([+*])+", "(a\\*)*", "ad\\d+ sale"])
    assert.equal(riskyRegex(s), false, s);
});

// D107: 카운트다운형·광고 명시형만 광고 스킵 단추다. 단독 "스킵" 류는 인트로 건너뛰기와 겹쳐 뺀다
test("isAdSkipText: 카운트다운형·광고 명시형 문구는 광고 스킵 단추다", () => {
  for (const s of ["5초 후 스킵", "5 초 후 건너뛰기", " 12초 후 광고 건너뛰기 ", "Skip in 5", "Skip in5", "Skip Ad in 5s", "skip ad in 3",
    "광고 건너뛰기", "광고 스킵", "Skip Ad", "skip ad", "Skip Ads", "3초후 스킵가능", "3초 후 스킵 가능", "광고 스킵 가능"])
    assert.equal(isAdSkipText(s), true, s);
});

test("isAdSkipText: 단독 스킵·인트로·다음 화·빈 글자는 아니다", () => {
  for (const s of ["스킵", "건너뛰기", "Skip", "인트로 건너뛰기", "Skip Intro", "다음 화 5초 후 재생", "5초 후 다음 영상",
    "Skip in", "광고", "", undefined, "5초", "5", "스킵 가능", "인트로 건너뛰기 가능"])
    assert.equal(isAdSkipText(s), false, String(s));
});

// D112: 광고 글자가 보이는 틀에서는 숫자 카운트다운과 단독 문구도 광고 스킵 단추다
test("isAdSkipText: 광고 글자가 있는 틀이면 숫자 카운트다운·단독 문구도 참, 그 밖은 그대로 거짓", () => {
  for (const s of ["5초", " 12 초 ", "5", "건너뛰기", "스킵", "Skip", "skip", "5초 후 스킵"])
    assert.equal(isAdSkipText(s, true), true, s);
  for (const s of ["인트로 건너뛰기", "Skip Intro", "다음 화", "광고", "", undefined])
    assert.equal(isAdSkipText(s, true), false, String(s));
});

test("isAdLabelText: 글자가 정확히 광고 표시일 때만 참", () => {
  for (const s of ["광고", " AD ", "Ad", "ad", "Advertisement"]) assert.equal(isAdLabelText(s), true, s);
  for (const s of ["광고 문의", "광고 건너뛰기", "Add", "ADS", "", undefined]) assert.equal(isAdLabelText(s), false, String(s));
});

// D116: 영상 앞에서 재생을 막는 광고 대기 단추. 영상 광고 판정(isAdSkipText)에는 들지 않는다
test("isAdGateText: 대기형 광고 단추 글자만 참이고, 영상 광고 판정과 겹치지 않는다", () => {
  for (const s of ["5초뒤 광고 SKIP", "5초 뒤 광고 skip", "3초 후 광고 SKIP", "광고 SKIP ▶", "광고 SKIP", " 10초뒤 광고 건너뛰기 ", "5초뒤 광고 스킵 가능"])
    assert.equal(isAdGateText(s), true, s);
  for (const s of ["SKIP", "스킵", "인트로 건너뛰기", "5초 후 스킵", "광고", "광고 문의", "5초", "", undefined,
    "광고 건너뛰기", "광고 스킵 가능", "3초 후 광고 스킵"])
    assert.equal(isAdGateText(s), false, String(s));
  for (const s of ["5초뒤 광고 SKIP", "광고 SKIP ▶"]) assert.equal(isAdSkipText(s), false, s);
});
