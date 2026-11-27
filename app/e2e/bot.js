const { chromium } = require('playwright');

const CONFIG = {
  baseUrl: 'https://sabarimalaonline.org/',
  headless: process.env.HEADLESS !== 'false',
  maxRounds: 3,
  maxEditAttempts: 3,
  actionTimeout: 10000,
  navTimeout: 15000,
};

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function formatTime(date = new Date()) {
  return date.toTimeString().split(' ')[0];
}

function log(message) {
  console.log(`[${formatTime()}] ${message}`);
}

/**
 * Opens the profile dropdown, navigates to #/pilgrimList, clicks Edit on the
 * target pilgrim row (ignoring hidden mobile/desktop duplicate cells), and
 * updates ID Proof Type to Voter ID on #/editPilgrim.
 */
async function editPilgrimToVoterId(page, options) {
  const {
    rowIndex = 0,
    serialNo,
    fullName,
    voterIdNumber,
    idProofOptionText = 'VOTER ID',
  } = options;

  log(`--- CHANGING DETAILS OF PILGRIM ROW ${rowIndex + 1} ---`);

  // 1. Ensure profile menu button is visible and expanded
  const profileBtn = page
    .locator('span.nav-link.logout-name[mat-icon-button]:visible')
    .first();
  await profileBtn.waitFor({ state: 'visible', timeout: CONFIG.actionTimeout });

  const isExpanded = await profileBtn.getAttribute('aria-expanded');
  if (isExpanded !== 'true') {
    await profileBtn.click();
  }

  // 2. Click "Pilgrim List" inside the expanded Angular Material menu
  const menuPanel = page
    .locator('.cdk-overlay-pane .mat-menu-panel.profileMenu:visible')
    .last();
  await menuPanel.waitFor({ state: 'visible', timeout: CONFIG.actionTimeout });

  const pilgrimListItem = menuPanel
    .locator('button.mat-menu-item', { hasText: /pilgrim list/i })
    .first();
  await pilgrimListItem.waitFor({ state: 'visible', timeout: CONFIG.actionTimeout });
  await pilgrimListItem.click();

  // 3. Wait for #/pilgrimList and visible Edit buttons
  await page.waitForURL(/#\/pilgrimList/i, { timeout: CONFIG.navTimeout });
  await page.waitForLoadState('networkidle', { timeout: CONFIG.actionTimeout }).catch(() => {});

  const visibleEditButtons = page.locator('.btn-edit:visible');
  await visibleEditButtons.first().waitFor({ state: 'visible', timeout: CONFIG.navTimeout });

  // 4. Find target row by S.No, Full Name, or visible index
  let targetEditBtn;

  if (serialNo !== undefined && serialNo !== null) {
    const matchingRow = page
      .locator('mat-row:visible, tr.mat-row:visible')
      .filter({ hasText: new RegExp(`\\b${escapeRegex(String(serialNo).trim())}\\b`) })
      .first();
    await matchingRow.waitFor({ state: 'visible', timeout: CONFIG.actionTimeout });
    targetEditBtn = matchingRow.locator('.btn-edit:visible').first();
  } else if (fullName) {
    const matchingRow = page
      .locator('mat-row:visible, tr.mat-row:visible')
      .filter({ hasText: new RegExp(escapeRegex(fullName.trim()), 'i') })
      .first();
    await matchingRow.waitFor({ state: 'visible', timeout: CONFIG.actionTimeout });
    targetEditBtn = matchingRow.locator('.btn-edit:visible').first();
  } else {
    const totalVisible = await visibleEditButtons.count();
    if (rowIndex < 0 || rowIndex >= totalVisible) {
      throw new Error(
        `reading the Pilgrim List: rowIndex ${rowIndex} out of bounds (found ${totalVisible} visible Edit buttons)`
      );
    }
    targetEditBtn = visibleEditButtons.nth(rowIndex);
  }

  // 5. Click Edit and wait for #/editPilgrim
  await targetEditBtn.scrollIntoViewIfNeeded();
  await targetEditBtn.click();
  await page.waitForURL(/#\/editPilgrim/i, { timeout: CONFIG.navTimeout });

  // 6. Select ID Proof Type -> Voter ID
  await selectIdProofType(page, idProofOptionText);

  // 7. Fill Voter ID number
  const idNumberInput = page
    .locator(
      'input[formcontrolname*="idProof" i], input[formcontrolname*="proofNo" i], input[name*="idProof" i], input[name*="proof" i], input[placeholder*="ID" i], input[placeholder*="Voter" i]'
    )
    .locator(':visible')
    .first();
  await idNumberInput.waitFor({ state: 'visible', timeout: CONFIG.actionTimeout });
  await idNumberInput.click();
  await idNumberInput.fill('');
  await idNumberInput.fill(voterIdNumber);

  // 8. Save / Update and wait for return to #/pilgrimList
  const saveBtn = page
    .locator('button:visible', { hasText: /update|save|submit/i })
    .first();
  await saveBtn.waitFor({ state: 'visible', timeout: CONFIG.actionTimeout });
  await saveBtn.click();

  await page.waitForURL(/#\/pilgrimList/i, { timeout: CONFIG.navTimeout });
  await page.locator('.btn-edit:visible').first().waitFor({ state: 'visible', timeout: CONFIG.navTimeout });
  log(`✅ Updated pilgrim row ${rowIndex + 1} to ${idProofOptionText}.`);
}

async function selectIdProofType(page, optionText) {
  const matSelect = page.locator('mat-select:visible').first();
  if ((await matSelect.count()) > 0) {
    await matSelect.click();
    const option = page
      .locator('.cdk-overlay-pane mat-option:visible', {
        hasText: new RegExp(escapeRegex(optionText), 'i'),
      })
      .first();
    await option.waitFor({ state: 'visible', timeout: CONFIG.actionTimeout });
    await option.click();
    return;
  }

  const nativeSelect = page.locator('select:visible').first();
  await nativeSelect.waitFor({ state: 'visible', timeout: CONFIG.actionTimeout });
  await nativeSelect.selectOption({ label: optionText }).catch(async () => {
    const labels = await nativeSelect.locator('option').allInnerTexts();
    const match = labels.find((t) => new RegExp(escapeRegex(optionText), 'i').test(t));
    if (!match) {
      throw new Error(`ID proof option "${optionText}" not found`);
    }
    await nativeSelect.selectOption({ label: match.trim() });
  });
}

/**
 * Checks if #wishlist-box currently contains items.
 */
async function hasWishlistItems(page) {
  const wishlistBox = page.locator('#wishlist-box');
  if ((await wishlistBox.count()) === 0) {
    return false;
  }

  const loader = wishlistBox.locator('#loader, .loader');
  if ((await loader.count()) > 0) {
    await loader.first().waitFor({ state: 'hidden', timeout: 8000 }).catch(() => {});
  }

  const itemCount = await wishlistBox
    .locator(
      '.wishlist-item:visible, .wish-item:visible, mat-row:visible, tr:visible, [class*="wishlist"] .card:visible, [class*="cart"] .item:visible'
    )
    .count()
    .catch(() => 0);

  if (itemCount > 0) {
    return true;
  }

  const boxText = (await wishlistBox.innerText().catch(() => ''))
    .replace(/\s+/g, ' ')
    .trim();
  if (!boxText || /wishlist is empty|empty|no items|no records/i.test(boxText)) {
    return false;
  }

  const actionCount = await wishlistBox
    .locator('button:visible, .btn-delete:visible, .fa-trash:visible, [class*="remove"]:visible')
    .count()
    .catch(() => 0);

  return actionCount > 0;
}

/**
 * Clears items from #wishlist-box if slots are not available.
 */
async function clearWishlist(page) {
  const wishlistBox = page.locator('#wishlist-box');
  while (await hasWishlistItems(page)) {
    const removeBtn = wishlistBox
      .locator(
        'button:visible, .btn-delete:visible, .delete-btn:visible, .remove-btn:visible, i[title*="remove" i]:visible, i[title*="delete" i]:visible'
      )
      .first();

    if ((await removeBtn.count()) === 0) {
      break;
    }

    await removeBtn.click();

    const confirmBtn = page
      .locator('.cdk-overlay-pane button:visible, .modal button:visible', {
        hasText: /yes|ok|confirm|delete|remove/i,
      })
      .first();
    if ((await confirmBtn.count()) > 0) {
      await confirmBtn.click().catch(() => {});
    }

    await page.waitForTimeout(600);
  }
}

/**
 * Handles wishlist state on fresh browser start / login:
 * - Empty -> logs "Wishlist is empty now." and proceeds to booking.
 * - Non-empty -> checks slot availability:
 *     - Available -> proceeds to book.
 *     - Not available -> clears wishlist, then proceeds to booking.
 */
async function handleWishlistOnSessionStart(page, checkSlotAvailable, proceedToBooking) {
  log('--- CHECKING WISHLIST ---');
  await page.waitForLoadState('networkidle', { timeout: CONFIG.actionTimeout }).catch(() => {});
  await page.waitForTimeout(800);

  const nonEmpty = await hasWishlistItems(page);
  if (!nonEmpty) {
    log('Wishlist is empty now.');
    return await proceedToBooking();
  }

  log('Wishlist has items. Checking slot availability...');
  const slotAvailable = await checkSlotAvailable(page);

  if (slotAvailable) {
    log('Slot available. Proceeding to book wishlisted items.');
    return await proceedToBooking();
  }

  log('Slot not available. Clearing wishlist...');
  await clearWishlist(page);
  log('Wishlist cleared. Proceeding to booking flow.');
  return await proceedToBooking();
}

// --- Hook these into your existing site-specific steps ---

async function loginAndNavigateToBooking(page, credentials) {
  await page.goto(CONFIG.baseUrl, { waitUntil: 'domcontentloaded', timeout: CONFIG.navTimeout });
  // TODO: Insert your existing login & navigation to Virtual-Q / #/darshan logic here
  log('Login attempt successful.');
  log('Navigated to Virtual-Q booking page.');
}

async function checkSlotAvailable(page) {
  // TODO: Insert your existing slot availability check for wishlisted items; return true/false
  return false;
}

async function runBookingFlow(page, pilgrims, shouldStop) {
  log('Booking page elements are stable. Starting checks.');
  log('--- STARTING DATE CHECK LOOP (Dynamic Month/Year Navigation) ---');
  // TODO: Insert your existing date check, route selection, wishlist add, and checkout logic here
  return { bookedAll: true, failedRowIndex: null };
}

async function runBot(pilgrims = [], credentials = {}, shouldStop = () => false) {
  let remainingRows = pilgrims.map((_, idx) => idx);
  let bookedCount = 0;

  for (let round = 1; round <= CONFIG.maxRounds && remainingRows.length > 0; round++) {
    if (shouldStop()) {
      log('Bot stopped before starting next round.');
      break;
    }

    log(`######## SESSION ${round}: opening a fresh browser, login starts from scratch ########`);
    log(`==================== ROUND ${round} ====================`);
    log(`Pilgrims to book now (rows): ${remainingRows.map((r) => r + 1).join(', ')}`);

    const browser = await chromium.launch({
      headless: CONFIG.headless,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });
    const context = await browser.newContext();
    const page = await context.newPage();

    try {
      await loginAndNavigateToBooking(page, credentials);

      const result = await handleWishlistOnSessionStart(
        page,
        () => checkSlotAvailable(page),
        () => runBookingFlow(page, pilgrims, shouldStop)
      );

      if (result && result.bookedAll) {
        bookedCount = pilgrims.length;
        remainingRows = [];
        break;
      }
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      log(`❌ Round ${round} error: ${msg}`);

      if (/avail previous booking/i.test(msg)) {
        const targetRowIdx = remainingRows[0];
        let edited = false;

        for (let attempt = 1; attempt <= CONFIG.maxEditAttempts; attempt++) {
          try {
            log(
              `🛠 Changing pilgrim details (Photo ID -> new Voter ID) of rows: ${targetRowIdx + 1} (edit ${attempt}/${CONFIG.maxEditAttempts})`
            );
            await editPilgrimToVoterId(page, {
              rowIndex: targetRowIdx,
              voterIdNumber: pilgrims[targetRowIdx]?.voterIdNumber || '',
            });
            edited = true;
            break;
          } catch (editErr) {
            log(`❌ EDIT FAILED for pilgrim row ${targetRowIdx + 1}: ${editErr.message}`);
          }
        }

        if (!edited) {
          log(
            `📊 STATUS: Booked ${bookedCount}/${pilgrims.length} | Remaining: ${remainingRows
              .map((r) => `row ${r + 1}`)
              .join(', ')} | Last site message: "${msg}" -> Edit failed`
          );
        }
      }

      log('🔁 Closing the browser and restarting from LOGIN to book these pilgrim(s)...');
    } finally {
      await browser.close().catch(() => {});
    }
  }

  return { bookedCount, remainingRows };
}

/**
 * Factory expected by server.js: runner: createBot(id)
 */
function createBot(botId) {
  let stopRequested = false;

  return {
    id: botId,
    async start(pilgrims = [], credentials = {}) {
      stopRequested = false;
      log(`Bot "${botId}" started.`);
      return await runBot(pilgrims, credentials, () => stopRequested);
    },
    async stop() {
      stopRequested = true;
      log(`Bot "${botId}" stop requested.`);
    },
    isStopRequested() {
      return stopRequested;
    },
  };
}

module.exports = {
  createBot,
  runBot,
  editPilgrimToVoterId,
  handleWishlistOnSessionStart,
  hasWishlistItems,
  clearWishlist,
};
