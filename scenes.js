export default class Scene {
  #objects = [];

  #eventListeners = [];

  constructor(objects = []) {
    for (let i = 0; i < objects.length; i += 1) {
      this.#objects.push(objects[i]);
    }
  }

  addEventListener(name, callback) {
    return this.#eventListeners.push({ name, _callback: callback, callback: callback.bind(this) });
  }

  removeEventListener(name) {
    for (let i = 0; i < this.#eventListeners.length; i += 1) {
      if (this.#eventListeners[i].name === name) {
        this.#eventListeners.splice(i, 1);
        return true;
      }
    }
    return false;
  }

  dispatchEvent(name, ...params) {
    for (let i = 0; i < this.#eventListeners.length; i += 1) {
      if (this.#eventListeners[i].name === name) {
        this.#eventListeners[i].callback(...params);
      }
    }
  }

  add(...objects) {
    for (let i = 0; i < objects.length; i += 1) {
      this.#objects.push(objects[i]);
    }
  }

  remove(object) {
    for (let i = 0; i < this.#objects.length; i += 1) {
      if (this.#objects[i] === object) {
        this.#objects.splice(i, 1);
        return true;
      }
    }
    return false;
  }

  update(deltaTime) {
    this.dispatchEvent('update', deltaTime);
    // Iterate over a copy: an object may remove itself (a Starlink leaving
    // the screen, a crashed ship), which would otherwise skip the next one.
    const objects = this.#objects.slice();
    for (let i = 0; i < objects.length; i += 1) {
      objects[i].update(deltaTime);
    }
  }

  render(ctx, Camera) {
    this.dispatchEvent('render', ctx, Camera);
    for (let i = 0; i < this.#objects.length; i += 1) {
      // `offstage`: Earth's pad, tower and plants during Moon/Mars missions
      if (!this.#objects[i].offstage) this.#objects[i].render(ctx, Camera);
    }
  }
}
