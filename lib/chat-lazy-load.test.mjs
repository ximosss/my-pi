import test from "node:test";
import assert from "node:assert/strict";

async function loadSubject() {
  return import("./chat-lazy-load.ts");
}

test("shows only the last visible render items", async () => {
  const { getVisibleRenderWindow } = await loadSubject();
  assert.deepEqual(getVisibleRenderWindow(200, 50), { startIndex: 150, hasMore: true });
});

test("shows all render items when the visible count reaches the total", async () => {
  const { getVisibleRenderWindow } = await loadSubject();
  assert.deepEqual(getVisibleRenderWindow(30, 50), { startIndex: 0, hasMore: false });
  assert.deepEqual(getVisibleRenderWindow(50, 50), { startIndex: 0, hasMore: false });
  assert.deepEqual(getVisibleRenderWindow(0, 50), { startIndex: 0, hasMore: false });
});

test("continues paging when render items outnumber source messages", async () => {
  const { getNextVisibleCount, getVisibleRenderWindow } = await loadSubject();
  let visibleCount = 50;

  visibleCount = getNextVisibleCount(visibleCount);
  assert.deepEqual(getVisibleRenderWindow(120, visibleCount), { startIndex: 20, hasMore: true });

  visibleCount = getNextVisibleCount(visibleCount);
  assert.deepEqual(getVisibleRenderWindow(120, visibleCount), { startIndex: 0, hasMore: false });
});

test("restores the viewport after prepending content", async () => {
  const { captureScrollDistance, restoreScrollTop } = await loadSubject();
  const savedDistance = captureScrollDistance(2000, 500);

  assert.equal(savedDistance, 1500);
  assert.equal(restoreScrollTop(2500, savedDistance), 1000);
});

test("restores top and bottom boundary positions", async () => {
  const { captureScrollDistance, restoreScrollTop } = await loadSubject();
  assert.equal(restoreScrollTop(3000, captureScrollDistance(2000, 0)), 1000);
  assert.equal(restoreScrollTop(3000, captureScrollDistance(2000, 2000)), 3000);
});

test("treats only the real message tail as live-follow attached", async () => {
  const {
    CHAT_SCROLL_REATTACH_TOLERANCE,
    CHAT_SCROLL_TAIL_TOLERANCE,
    getLiveFollowAttached,
    isScrollAtTail,
  } = await loadSubject();

  assert.equal(CHAT_SCROLL_TAIL_TOLERANCE, 8);
  assert.equal(CHAT_SCROLL_REATTACH_TOLERANCE, 96);
  assert.deepEqual(
    [392, 391.99, 400].map((scrollTop) => isScrollAtTail(scrollTop, 600, 1000)),
    [true, false, true],
  );
  assert.equal(isScrollAtTail(0, 600, 400), true);

  // Layout growth alone must not detach a view that was already following.
  assert.equal(getLiveFollowAttached(true, 400, 400, 600, 1040), true);
  // Any upward movement outside the strict tail tolerance detaches, even inside
  // the wider downward-only reattach window.
  assert.equal(getLiveFollowAttached(true, 400, 380, 600, 1000), false);
  assert.equal(getLiveFollowAttached(false, 380, 370, 600, 1000), false);
  // A detached view stays detached until downward movement enters the reattach window.
  assert.equal(getLiveFollowAttached(false, 280, 303, 600, 1000), false);
  assert.equal(getLiveFollowAttached(false, 303, 304, 600, 1000), true);
  // Reaching the old tail still reattaches after one to four new rendered lines.
  for (const lines of [1, 2, 3, 4]) {
    assert.equal(getLiveFollowAttached(false, 380, 400, 600, 1000 + lines * 24), true);
  }
  assert.equal(getLiveFollowAttached(false, 380, 400, 600, 1120), false);
  // Streaming growth without downward user movement must not reattach.
  assert.equal(getLiveFollowAttached(false, 400, 400, 600, 1096), false);
  assert.equal(getLiveFollowAttached(false, 391, 392, 600, 1000), true);
});

test("prompt anchor spacer uses the rendered content end", async () => {
  const { getPromptAnchorSpacerHeight } = await loadSubject();
  const initial = getPromptAnchorSpacerHeight(400, 700, 600);
  const afterRender = getPromptAnchorSpacerHeight(400, 700, 600);

  assert.equal(initial, 300);
  assert.equal(afterRender, initial);
});

test("prompt anchor spacer includes the viewport deficit for short conversations", async () => {
  const { getPromptAnchorSpacerHeight } = await loadSubject();
  const targetTop = 168;
  const clientHeight = 579;

  let contentHeight = 411;
  let spacerHeight = getPromptAnchorSpacerHeight(targetTop, contentHeight, clientHeight);
  assert.equal(spacerHeight, 336);
  assert.equal(contentHeight + spacerHeight - clientHeight, targetTop);

  contentHeight += 24;
  spacerHeight = getPromptAnchorSpacerHeight(targetTop, contentHeight, clientHeight);
  assert.equal(spacerHeight, 312);
  assert.equal(contentHeight + spacerHeight - clientHeight, targetTop);
});

test("prompt anchor spacer clamps at zero once content can reach the target", async () => {
  const { getPromptAnchorSpacerHeight } = await loadSubject();
  assert.equal(getPromptAnchorSpacerHeight(100, 750, 600), 0);
  assert.equal(getPromptAnchorSpacerHeight(-20, 200, 600), 0);
});

test("prompt anchor spacer rounds fractional layout measurements up", async () => {
  const { getPromptAnchorSpacerHeight } = await loadSubject();
  assert.equal(getPromptAnchorSpacerHeight(400.25, 700, 600), 301);
});

test("streaming content consumes the prompt anchor before advancing the tail", async () => {
  const { getPromptAnchorSpacerHeight } = await loadSubject();
  const targetTop = 400;
  const clientHeight = 600;

  let contentHeight = 700;
  let spacerHeight = getPromptAnchorSpacerHeight(targetTop, contentHeight, clientHeight);
  assert.equal(spacerHeight, 300);
  assert.equal(contentHeight + spacerHeight - clientHeight, targetTop);

  contentHeight += 120;
  spacerHeight = getPromptAnchorSpacerHeight(targetTop, contentHeight, clientHeight);
  assert.equal(spacerHeight, 180);
  assert.equal(contentHeight + spacerHeight - clientHeight, targetTop);

  contentHeight += 180;
  spacerHeight = getPromptAnchorSpacerHeight(targetTop, contentHeight, clientHeight);
  assert.equal(spacerHeight, 0);
  assert.equal(contentHeight - clientHeight, targetTop);

  contentHeight += 40;
  spacerHeight = getPromptAnchorSpacerHeight(targetTop, contentHeight, clientHeight);
  assert.equal(spacerHeight, 0);
  assert.equal(contentHeight - clientHeight, targetTop + 40);
});

test("prompt anchor recovery restores the current turn after process collapse even when detached", async () => {
  const { getPromptAnchorRecoveryScrollTop } = await loadSubject();

  // Initial prompt send always anchors the user message to the top.
  assert.equal(
    getPromptAnchorRecoveryScrollTop({
      needsInitialAdjustment: true,
      previousSpacerHeight: 0,
      nextSpacerHeight: 400,
      isNearBottom: false,
      previousScrollTop: 1000,
      currentScrollTop: 1000,
      targetTop: 1200,
    }),
    1200,
  );

  // Streaming growth (spacer shrinking) never forces a jump.
  assert.equal(
    getPromptAnchorRecoveryScrollTop({
      needsInitialAdjustment: false,
      previousSpacerHeight: 400,
      nextSpacerHeight: 200,
      isNearBottom: true,
      previousScrollTop: 1200,
      currentScrollTop: 1200,
      targetTop: 1200,
    }),
    null,
  );

  // Live-following user whose process details collapse restores targetTop.
  assert.equal(
    getPromptAnchorRecoveryScrollTop({
      needsInitialAdjustment: false,
      previousSpacerHeight: 0,
      nextSpacerHeight: 384,
      isNearBottom: true,
      previousScrollTop: 2600,
      currentScrollTop: 2600,
      targetTop: 2984,
    }),
    2984,
  );

  // Detached user inspecting tools inside the current turn (scrollTop >= targetTop)
  // who got browser-clamped upward into the previous answer recovers to targetTop.
  assert.equal(
    getPromptAnchorRecoveryScrollTop({
      needsInitialAdjustment: false,
      previousSpacerHeight: 0,
      nextSpacerHeight: 384,
      isNearBottom: false,
      previousScrollTop: 3500,
      currentScrollTop: 2600,
      targetTop: 2984,
    }),
    2984,
  );

  // Detached user slightly above targetTop who got involuntarily clamped further up
  // is restored to their exact pre-collapse scrollTop.
  assert.equal(
    getPromptAnchorRecoveryScrollTop({
      needsInitialAdjustment: false,
      previousSpacerHeight: 0,
      nextSpacerHeight: 384,
      isNearBottom: false,
      previousScrollTop: 2900,
      currentScrollTop: 2600,
      targetTop: 2984,
    }),
    2900,
  );

  // History reader scrolled well above the collapse clamp stays undisturbed.
  assert.equal(
    getPromptAnchorRecoveryScrollTop({
      needsInitialAdjustment: false,
      previousSpacerHeight: 0,
      nextSpacerHeight: 384,
      isNearBottom: false,
      previousScrollTop: 1200,
      currentScrollTop: 1200,
      targetTop: 2984,
    }),
    null,
  );

  // Manual upward scroll into an earlier turn is never overridden.
  assert.equal(
    getPromptAnchorRecoveryScrollTop({
      needsInitialAdjustment: false,
      previousSpacerHeight: 0,
      nextSpacerHeight: 384,
      isNearBottom: false,
      previousScrollTop: 2600,
      currentScrollTop: 2600,
      targetTop: 2984,
    }),
    null,
  );
});
