/**
 * Power automation — macOS sleep/wake/idle via Electron's powerMonitor.
 *
 *  - offOnSleep:      snapshot the current state and turn the strip off when
 *                     the system suspends or the screen locks.
 *  - restoreOnWake:   re-apply that snapshot on resume/unlock.
 *  - idleOffMinutes:  turn off after N minutes of user inactivity; restore
 *                     automatically when activity returns (only if it was the
 *                     idle rule that turned it off).
 */

const { powerMonitor } = require('electron');

function attach({ controller, cfg }) {
  let sleepSnapshot = null;
  let idleSnapshot = null;

  const goDark = () => {
    if (!cfg.power?.offOnSleep) return;
    if (controller.state.mode !== 'off') {
      sleepSnapshot = controller.snapshot();
      controller.off().catch(() => {});
    }
  };
  const restore = () => {
    if (!cfg.power?.restoreOnWake || !sleepSnapshot) return;
    const snap = sleepSnapshot;
    sleepSnapshot = null;
    // Give USB re-enumeration a moment after wake before streaming commands.
    setTimeout(() => controller.applySnapshot(snap).catch(() => {}), 2500);
  };

  powerMonitor.on('suspend', goDark);
  powerMonitor.on('lock-screen', goDark);
  powerMonitor.on('resume', restore);
  powerMonitor.on('unlock-screen', restore);

  // Idle-off polling (30s granularity is plenty for a minutes-scale setting).
  setInterval(() => {
    const mins = cfg.power?.idleOffMinutes | 0;
    if (!mins) return;
    const idleSec = powerMonitor.getSystemIdleTime();
    if (idleSec >= mins * 60) {
      if (!idleSnapshot && controller.state.mode !== 'off') {
        idleSnapshot = controller.snapshot();
        controller.off().catch(() => {});
      }
    } else if (idleSnapshot) {
      const snap = idleSnapshot;
      idleSnapshot = null;
      controller.applySnapshot(snap).catch(() => {});
    }
  }, 30000);
}

module.exports = { attach };
