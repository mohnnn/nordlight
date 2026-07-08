/**
 * Scenes — named snapshots of the full light state, recallable in one click
 * from the tray or the Scenes view. Persisted in cfg.scenes.
 */

const crypto = require('crypto');

class Scenes {
  constructor(controller) {
    this.controller = controller;
    this.cfg = controller.cfg;
    if (!Array.isArray(this.cfg.scenes)) this.cfg.scenes = [];
    this._lastApplied = null;
  }

  list() { return this.cfg.scenes.map(({ id, name }) => ({ id, name })); }
  listFull() { return this.cfg.scenes; }

  save(name) {
    const scene = {
      id: crypto.randomUUID(),
      name: (name || 'Scene').trim() || 'Scene',
      snapshot: this.controller.snapshot(),
    };
    this.cfg.scenes.push(scene);
    this.controller.save();
    this.controller._emit();
    return scene;
  }

  rename(id, name) {
    const s = this.cfg.scenes.find((x) => x.id === id);
    if (s) { s.name = (name || s.name).trim() || s.name; this.controller.save(); this.controller._emit(); }
    return this.list();
  }

  /** Overwrite an existing scene's snapshot with the current state. */
  update(id) {
    const s = this.cfg.scenes.find((x) => x.id === id);
    if (s) { s.snapshot = this.controller.snapshot(); this.controller.save(); this.controller._emit(); }
    return this.list();
  }

  remove(id) {
    this.cfg.scenes = this.cfg.scenes.filter((x) => x.id !== id);
    this.controller.save();
    this.controller._emit();
    return this.list();
  }

  reorder(ids) {
    const byId = new Map(this.cfg.scenes.map((s) => [s.id, s]));
    const next = ids.map((id) => byId.get(id)).filter(Boolean);
    for (const s of this.cfg.scenes) if (!ids.includes(s.id)) next.push(s);
    this.cfg.scenes = next;
    this.controller.save();
    this.controller._emit();
    return this.list();
  }

  async apply(id) {
    const s = this.cfg.scenes.find((x) => x.id === id);
    if (!s) return null;
    this._lastApplied = id;
    return this.controller.applySnapshot(s.snapshot);
  }

  /** Cycle to the next/prev saved scene relative to the last applied one (for hotkeys). */
  async cycle(dir = 1) {
    const list = this.cfg.scenes;
    if (!list.length) return null;
    const cur = list.findIndex((x) => x.id === this._lastApplied);
    const next = (((cur < 0 ? 0 : cur + dir) % list.length) + list.length) % list.length;
    return this.apply(list[next].id);
  }
}

module.exports = Scenes;
