// storage.js — IndexedDB persistence for photos, videos, projects
export class Store {
  constructor() { this.db = null; }
  open() {
    return new Promise((res, rej) => {
      const req = indexedDB.open('mediaqua-terrarium', 2);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('photos')) db.createObjectStore('photos', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('videos')) db.createObjectStore('videos', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
      };
      req.onsuccess = () => { this.db = req.result; res(this); };
      req.onerror = () => rej(req.error);
    });
  }
  _tx(store, mode) { return this.db.transaction(store, mode).objectStore(store); }
  _req(r) { return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }

  async putPhoto(rec) { rec.id = rec.id || ('p' + Date.now() + Math.random().toString(36).slice(2, 6)); await this._req(this._tx('photos', 'readwrite').put(rec)); return rec.id; }
  async getPhoto(id) { return this._req(this._tx('photos', 'readonly').get(id)); }
  async listPhotos() { return (await this._req(this._tx('photos', 'readonly').getAll())).sort((a, b) => b.meta.taken - a.meta.taken); }
  async deletePhoto(id) { await this._req(this._tx('photos', 'readwrite').delete(id)); }

  async putVideo(rec) { rec.id = rec.id || ('v' + Date.now() + Math.random().toString(36).slice(2, 6)); await this._req(this._tx('videos', 'readwrite').put(rec)); return rec.id; }
  async getVideo(id) { return this._req(this._tx('videos', 'readonly').get(id)); }
  async listVideos() { return (await this._req(this._tx('videos', 'readonly').getAll())).sort((a, b) => b.meta.taken - a.meta.taken); }
  async deleteVideo(id) { await this._req(this._tx('videos', 'readwrite').delete(id)); }

  async putProject(rec) { rec.id = rec.id || ('prj' + Date.now()); await this._req(this._tx('projects', 'readwrite').put(rec)); return rec.id; }
  async getProject(id) { return this._req(this._tx('projects', 'readonly').get(id)); }
  async listProjects() { return (await this._req(this._tx('projects', 'readonly').getAll())).sort((a, b) => b.saved - a.saved); }
  async deleteProject(id) { await this._req(this._tx('projects', 'readwrite').delete(id)); }

  async stats() {
    const p = await this.listPhotos(), v = await this.listVideos();
    const species = new Set();
    p.forEach(x => (x.meta.species || []).forEach(s => species.add(s)));
    return { photos: p.length, videos: v.length, species: [...species] };
  }
}
