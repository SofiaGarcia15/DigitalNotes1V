/* ------------------------------------------------------------------
   Digital Notes 2026 - IndexedDB Storage Engine (db.js)
   ------------------------------------------------------------------ */

(function(window) {
  const DB_NAME = 'DigitalNotesDB';
  const DB_VERSION = 2;
  let dbInstance = null;

  // --- Database Initialization ---
  function init() {
    return new Promise((resolve, reject) => {
      if (dbInstance) return resolve(dbInstance);

      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = function(e) {
        const db = e.target.result;
        
        if (!db.objectStoreNames.contains('notebooks')) {
          db.createObjectStore('notebooks', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('notes')) {
          db.createObjectStore('notes', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('texts')) {
          db.createObjectStore('texts', { keyPath: 'noteId' });
        }
        if (!db.objectStoreNames.contains('images')) {
          db.createObjectStore('images', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('stickers')) {
          db.createObjectStore('stickers', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('drawings')) {
          db.createObjectStore('drawings', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('templates')) {
          db.createObjectStore('templates', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('thumbnails')) {
          db.createObjectStore('thumbnails', { keyPath: 'noteId' });
        }
      };

      request.onsuccess = function(e) {
        dbInstance = e.target.result;
        resolve(dbInstance);
      };

      request.onerror = function(e) {
        console.error('Failed to open IndexedDB:', e.target.error);
        reject(e.target.error);
      };
    });
  }

  // --- Generic Store CRUD Helpers ---
  function getStore(storeName, mode = 'readonly') {
    const transaction = dbInstance.transaction(storeName, mode);
    return transaction.objectStore(storeName);
  }

  function getAll(storeName) {
    return new Promise((resolve, reject) => {
      const store = getStore(storeName);
      const request = store.getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  function get(storeName, key) {
    return new Promise((resolve, reject) => {
      const store = getStore(storeName);
      const request = store.get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  function put(storeName, value) {
    return new Promise((resolve, reject) => {
      const store = getStore(storeName, 'readwrite');
      const request = store.put(value);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  function deleteRecord(storeName, key) {
    return new Promise((resolve, reject) => {
      const store = getStore(storeName, 'readwrite');
      const request = store.delete(key);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }

  // --- Asset Compression ---
  function compressImageBlob(blobOrFile, maxDim = 1200) {
    return new Promise((resolve) => {
      const img = new Image();
      const url = URL.createObjectURL(blobOrFile);
      img.onload = () => {
        URL.revokeObjectURL(url);
        const canvas = document.createElement('canvas');
        let width = img.width;
        let height = img.height;
        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        
        // WebP is primary, with 0.8 quality (crisp, small size, preserves transparency)
        canvas.toBlob((blob) => {
          if (blob) {
            resolve(blob);
          } else {
            // Fallback to original type or png
            const type = blobOrFile.type || 'image/png';
            canvas.toBlob((fallbackBlob) => {
              resolve(fallbackBlob || blobOrFile);
            }, type, 0.8);
          }
        }, 'image/webp', 0.8);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        resolve(blobOrFile); // Fallback to original
      };
      img.src = url;
    });
  }

  // Convert base64 dataUrl to Blob
  function dataURLtoBlob(dataUrl) {
    const parts = dataUrl.split(',');
    const mime = parts[0].match(/:(.*?);/)[1];
    const bstr = atob(parts[1]);
    let n = bstr.length;
    const u8arr = new Uint8Array(n);
    while (n--) {
      u8arr[n] = bstr.charCodeAt(n);
    }
    return new Blob([u8arr], { type: mime });
  }

  function capitalizeFirstLetter(str) {
    if (!str || typeof str !== 'string') return str;
    const match = str.match(/^(\s*)([a-zà-ÿ])/);
    if (match) {
      const leading = match[1];
      const char = match[2];
      const idx = leading.length;
      return str.slice(0, idx) + char.toUpperCase() + str.slice(idx + 1);
    }
    return str;
  }

  function cleanAndParseTitle(rawTitle) {
    if (!rawTitle || typeof rawTitle !== 'string') {
      return { text: '', font: '', color: '' };
    }
    let str = rawTitle.replace(/&nbsp;/gi, ' ').replace(/\u00A0/g, ' ').trim();
    if (!str) {
      return { text: '', font: '', color: '' };
    }
    let font = '';
    let color = '';
    if (/<[a-z][\s\S]*>/i.test(str)) {
      try {
        const parser = new DOMParser();
        const doc = parser.parseFromString(`<div>${str}</div>`, 'text/html');
        const root = doc.body.firstElementChild;
        if (root) {
          const fontEls = root.querySelectorAll('font, span, [style*="font-family"], [style*="color"], [color], [face]');
          fontEls.forEach(el => {
            if (el.getAttribute('face')) font = el.getAttribute('face');
            if (el.getAttribute('color')) color = el.getAttribute('color');
            if (el.style && el.style.fontFamily) font = el.style.fontFamily.replace(/['"]/g, '');
            if (el.style && el.style.color) color = el.style.color;
          });
          let cleanText = (root.textContent || '').replace(/&nbsp;/gi, ' ').replace(/\u00A0/g, ' ').replace(/\s+/g, ' ').trim();
          cleanText = capitalizeFirstLetter(cleanText);
          return { text: cleanText, html: cleanText, font: font, color: color };
        }
      } catch (e) {
        console.error('cleanAndParseTitle error:', e);
      }
    }
    let cleanText = str.replace(/<[^>]*>/g, '').replace(/&nbsp;/gi, ' ').replace(/\u00A0/g, ' ').replace(/\s+/g, ' ').trim();
    cleanText = capitalizeFirstLetter(cleanText);
    return { text: cleanText, html: cleanText, font: '', color: '' };
  }

  // --- Security & Data Integrity Helpers ---
  function sanitizeNoteHTML(html) {
    if (!html || typeof html !== 'string') return '';
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(html, 'text/html');

      // Convert obsolete <font> tags to modern <span style="...">
      doc.querySelectorAll('font').forEach(fontEl => {
        const span = doc.createElement('span');
        const face = fontEl.getAttribute('face');
        const color = fontEl.getAttribute('color');
        let styles = [];
        if (face) styles.push(`font-family: ${face}`);
        if (color) styles.push(`color: ${color}`);
        if (fontEl.getAttribute('style')) styles.push(fontEl.getAttribute('style'));
        if (styles.length > 0) span.setAttribute('style', styles.join('; '));
        while (fontEl.firstChild) {
          span.appendChild(fontEl.firstChild);
        }
        if (fontEl.parentNode) {
          fontEl.parentNode.replaceChild(span, fontEl);
        }
      });

      // Remove dangerous executable or framing elements
      const forbiddenTags = ['SCRIPT', 'IFRAME', 'OBJECT', 'EMBED', 'FORM', 'BASE', 'META', 'LINK', 'APPLET', 'FRAME', 'FRAMESET'];
      forbiddenTags.forEach(tag => {
        doc.querySelectorAll(tag).forEach(el => el.remove());
      });

      // Clean all elements from malicious attributes and protocols
      doc.querySelectorAll('*').forEach(el => {
        const attrs = Array.from(el.attributes);
        for (let attr of attrs) {
          if (/^on/i.test(attr.name)) {
            el.removeAttribute(attr.name);
          }
        }

        ['src', 'href', 'action', 'data'].forEach(attrName => {
          if (el.hasAttribute(attrName)) {
            const val = (el.getAttribute(attrName) || '').trim();
            if (/^(javascript|vbscript|data:text\/html):/i.test(val)) {
              el.removeAttribute(attrName);
            }
          }
        });
      });

      return doc.body.innerHTML;
    } catch (e) {
      console.error('sanitizeNoteHTML error:', e);
      return html;
    }
  }

  function validateBackupJSON(backup) {
    if (!backup || typeof backup !== 'object' || Array.isArray(backup)) {
      throw new Error('El archivo de respaldo debe ser un objeto JSON válido.');
    }

    const validStores = ['notebooks', 'notes', 'texts', 'thumbnails', 'images', 'stickers', 'drawings', 'templates'];
    let hasValidData = false;

    for (let storeName of validStores) {
      if (backup[storeName] !== undefined) {
        if (!Array.isArray(backup[storeName])) {
          throw new Error(`Estructura inválida: '${storeName}' debe ser un arreglo de datos.`);
        }
        hasValidData = true;

        backup[storeName].forEach(item => {
          if (item && typeof item === 'object') {
            if (typeof item.content === 'string') {
              item.content = sanitizeNoteHTML(item.content);
            }
            if (typeof item.title === 'string') {
              item.title = item.title.replace(/<[^>]*>?/gm, '').trim();
            }
          }
        });
      }
    }

    if (!hasValidData) {
      throw new Error('El archivo JSON no contiene datos compatibles con Digital Notes.');
    }

    return true;
  }

  function validateAssetFile(fileOrBlob, maxMB = 25) {
    if (!fileOrBlob) return false;
    const sizeMB = fileOrBlob.size / (1024 * 1024);
    if (sizeMB > maxMB) {
      throw new Error(`El archivo excede el tamaño máximo permitido de ${maxMB}MB.`);
    }
    if (fileOrBlob.type) {
      const allowedTypes = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml', 'image/bmp'];
      if (!allowedTypes.includes(fileOrBlob.type.toLowerCase()) && !fileOrBlob.type.startsWith('image/')) {
        throw new Error('Tipo de archivo no permitido. Solo se permiten imágenes.');
      }
    }
    return true;
  }

  function safeSetLocalStorage(key, value) {
    try {
      const serialized = typeof value === 'string' ? value : JSON.stringify(value);
      localStorage.setItem(key, serialized);
      return true;
    } catch (e) {
      console.error('LocalStorage quota error:', e);
      return false;
    }
  }

  function safeGetLocalStorage(key) {
    try {
      const item = localStorage.getItem(key);
      if (!item) return null;
      try {
        return JSON.parse(item);
      } catch (e) {
        return item;
      }
    } catch (e) {
      return null;
    }
  }

  // --- Asset Management helpers ---
  async function saveAsset(storeName, asset) {
    // asset is { id, noteId, data: Blob }
    return put(storeName, asset);
  }

  async function getAsset(storeName, id) {
    const record = await get(storeName, id);
    return record ? record.data : null;
  }

  async function deleteAsset(storeName, id) {
    return deleteRecord(storeName, id);
  }

  // --- Hydration / Dehydration of HTML ---
  async function hydrateNoteHTML(noteId, html) {
    if (!html) return '';
    const cleanHtml = sanitizeNoteHTML(html);
    const parser = new DOMParser();
    const doc = parser.parseFromString(cleanHtml, 'text/html');
    const imgs = doc.querySelectorAll('img');
    
    for (let img of imgs) {
      const src = img.getAttribute('src') || '';
      if (src.startsWith('asset://')) {
        const parts = src.replace('asset://', '').split('/');
        if (parts.length === 2) {
          const storeName = parts[0];
          const assetId = parts[1];
          try {
            const blob = await getAsset(storeName, assetId);
            if (blob) {
              const blobUrl = URL.createObjectURL(blob);
              img.setAttribute('src', blobUrl);
              img.src = blobUrl;
              img.setAttribute('data-asset-id', assetId);
              img.setAttribute('data-asset-store', storeName);
            }
          } catch (e) {
            console.error(`Failed to load asset ${src}:`, e);
          }
        }
      }
    }
    return doc.body.innerHTML;
  }

  async function dehydrateNoteHTML(noteId, html) {
    if (!html) return { html: '', newAssets: [] };
    const cleanHtml = sanitizeNoteHTML(html);
    const parser = new DOMParser();
    const doc = parser.parseFromString(cleanHtml, 'text/html');
    const imgs = doc.querySelectorAll('img');
    const newAssets = [];
    
    for (let img of imgs) {
      const src = img.getAttribute('src') || '';
      const assetId = img.getAttribute('data-asset-id');
      const assetStore = img.getAttribute('data-asset-store');
      
      if (src.startsWith('asset://')) {
        continue;
      }
      
      if (assetId && assetStore && !src.startsWith('data:')) {
        img.setAttribute('src', `asset://${assetStore}/${assetId}`);
      } else if (src.startsWith('data:') || src.startsWith('blob:')) {
        let storeName = 'images';
        if (img.classList.contains('template-inline')) {
          storeName = 'templates';
        } else if (img.classList.contains('drawing-fs') || src.includes('drawing')) {
          storeName = 'drawings';
        }
        
        const newId = `${storeName}-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
        try {
          let blob;
          if (src.startsWith('data:')) {
            blob = dataURLtoBlob(src);
          } else {
            blob = await fetch(src).then(r => r.blob());
          }
          
          validateAssetFile(blob);
          const compressedBlob = await compressImageBlob(blob);
          newAssets.push({ storeName, id: newId, noteId, blob: compressedBlob });
          
          img.setAttribute('data-asset-id', newId);
          img.setAttribute('data-asset-store', storeName);
          img.setAttribute('src', `asset://${storeName}/${newId}`);
        } catch (e) {
          console.error('Error saving new asset:', e);
          if (assetId && assetStore) {
            img.setAttribute('src', `asset://${assetStore}/${assetId}`);
          }
        }
      }
    }
    
    return {
      html: doc.body.innerHTML,
      newAssets
    };
  }

  // --- Save note thumbnail ---
  async function saveNoteThumbnail(noteId, html) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    const firstImg = doc.querySelector('img');
    
    if (!firstImg) {
      await deleteRecord('thumbnails', noteId);
      return false;
    }
    
    const src = firstImg.getAttribute('src') || '';
    try {
      let blob;
      if (src.startsWith('asset://')) {
        const parts = src.replace('asset://', '').split('/');
        if (parts.length === 2) {
          blob = await getAsset(parts[0], parts[1]);
        }
      } else if (src.startsWith('data:')) {
        blob = dataURLtoBlob(src);
      } else if (src.startsWith('blob:')) {
        blob = await fetch(src).then(r => r.blob());
      }
      
      if (blob) {
        const thumbBlob = await compressImageBlob(blob, 200);
        await put('thumbnails', { noteId, id: noteId, data: thumbBlob });
        return true;
      }
    } catch (e) {
      console.error('Error saving note thumbnail:', e);
    }
    return false;
  }

  // --- Bulk Deletions ---
  async function deleteNote(id) {
    await deleteRecord('notes', id);
    await deleteRecord('texts', id);
    await deleteRecord('thumbnails', id);
    
    // Clean up assets in other stores
    const assetStores = ['images', 'stickers', 'drawings', 'templates'];
    for (let storeName of assetStores) {
      const store = getStore(storeName, 'readwrite');
      const request = store.openCursor();
      request.onsuccess = (e) => {
        const cursor = e.target.result;
        if (cursor) {
          if (cursor.value.noteId === id) {
            cursor.delete();
          }
          cursor.continue();
        }
      };
    }
  }

  // --- Export and Import Helpers ---
  async function exportFullBackup() {
    const notebooks = await getAll('notebooks');
    const notes = await getAll('notes');
    const texts = await getAll('texts');
    const thumbnails = await getAll('thumbnails');

    // Convert blobs to base64 for JSON export
    const blobToDataURL = (blob) => new Promise((res) => {
      const reader = new FileReader();
      reader.onloadend = () => res(reader.result);
      reader.readAsDataURL(blob);
    });

    const exportAssets = async (storeName) => {
      const assets = await getAll(storeName);
      const converted = [];
      for (let asset of assets) {
        if (asset.data instanceof Blob) {
          const dataUrl = await blobToDataURL(asset.data);
          converted.push({ id: asset.id, noteId: asset.noteId, data: dataUrl });
        } else {
          converted.push(asset);
        }
      }
      return converted;
    };

    const images = await exportAssets('images');
    const stickers = await exportAssets('stickers');
    const drawings = await exportAssets('drawings');
    const templates = await exportAssets('templates');
    
    const convertedThumbnails = [];
    for (let thumb of thumbnails) {
      if (thumb.data instanceof Blob) {
        const dataUrl = await blobToDataURL(thumb.data);
        convertedThumbnails.push({ noteId: thumb.noteId, data: dataUrl });
      } else {
        convertedThumbnails.push(thumb);
      }
    }

    return {
      notebooks,
      notes,
      texts,
      thumbnails: convertedThumbnails,
      images,
      stickers,
      drawings,
      templates
    };
  }

  async function importFullBackup(backup) {
    if (!backup) throw new Error('No se proporcionaron datos de respaldo.');

    // Validate schema BEFORE clearing stores to protect user data from corruption
    validateBackupJSON(backup);

    const clearStore = (storeName) => new Promise((resolve) => {
      const store = getStore(storeName, 'readwrite');
      const request = store.clear();
      request.onsuccess = () => resolve();
      request.onerror = () => resolve();
    });

    const stores = ['notebooks', 'notes', 'texts', 'thumbnails', 'images', 'stickers', 'drawings', 'templates'];
    for (let s of stores) {
      await clearStore(s);
    }

    const saveBackupStore = async (storeName, data, isThumbnail = false) => {
      if (!data || !Array.isArray(data)) return;
      for (let item of data) {
        if (item.data && typeof item.data === 'string' && item.data.startsWith('data:')) {
          item.data = dataURLtoBlob(item.data);
        }
        await put(storeName, item);
      }
    };

    if (backup.notebooks) await saveBackupStore('notebooks', backup.notebooks);
    if (backup.notes) await saveBackupStore('notes', backup.notes);
    if (backup.texts) await saveBackupStore('texts', backup.texts);
    if (backup.thumbnails) {
      for (let thumb of backup.thumbnails) {
        if (thumb.data && typeof thumb.data === 'string' && thumb.data.startsWith('data:')) {
          thumb.data = dataURLtoBlob(thumb.data);
        }
        await put('thumbnails', thumb);
      }
    }
    if (backup.images) await saveBackupStore('images', backup.images);
    if (backup.stickers) await saveBackupStore('stickers', backup.stickers);
    if (backup.drawings) await saveBackupStore('drawings', backup.drawings);
    if (backup.templates) await saveBackupStore('templates', backup.templates);
  }

  async function clearAllData() {
    const clearStore = (storeName) => new Promise((resolve) => {
      try {
        const store = getStore(storeName, 'readwrite');
        const request = store.clear();
        request.onsuccess = () => resolve();
        request.onerror = () => resolve();
      } catch (e) {
        resolve();
      }
    });

    const stores = ['notebooks', 'notes', 'texts', 'thumbnails', 'images', 'stickers', 'drawings', 'templates'];
    for (let s of stores) {
      await clearStore(s);
    }
    try {
      localStorage.removeItem('digitalNotesConfig');
      localStorage.removeItem('digital_notes_v1');
      localStorage.removeItem('digital_notes_data');
    } catch (e) {}
  }

  // --- Card Preview Helpers ---
  function isStickerImg(img) {
    if (!img) return false;
    const cls = (img.className || '').toLowerCase();
    const alt = (img.getAttribute('alt') || '').toLowerCase();
    const store = (img.getAttribute('data-asset-store') || '').toLowerCase();
    const src = (img.getAttribute('src') || img.src || '').toLowerCase();
    
    if (cls.includes('sticker') || store === 'stickers' || alt.includes('sticker')) return true;
    if (src.includes('/stickers/') || src.includes('sticker')) return true;
    return false;
  }

  function isDarkColor(color) {
    if (!color) return false;
    color = color.trim().toLowerCase();
    if (color.startsWith('#')) {
      let hex = color.substring(1);
      if (hex.length === 3) hex = hex.split('').map(c => c + c).join('');
      const r = parseInt(hex.substring(0, 2), 16);
      const g = parseInt(hex.substring(2, 4), 16);
      const b = parseInt(hex.substring(4, 6), 16);
      return (r * 0.299 + g * 0.587 + b * 0.114) < 128;
    }
    if (color.startsWith('rgb')) {
      const match = color.match(/\d+/g);
      if (match && match.length >= 3) {
        const r = parseInt(match[0], 10);
        const g = parseInt(match[1], 10);
        const b = parseInt(match[2], 10);
        return (r * 0.299 + g * 0.587 + b * 0.114) < 128;
      }
    }
    return false;
  }

  function renderNoteCardContents(card, n, options = {}) {
    if (!card || !n) return;
    card.innerHTML = '';

    card.style.removeProperty('background');

    let cardBgColor = n.bgColor || '';
    if (typeof cardBgColor === 'string' && cardBgColor.includes('url(')) {
      cardBgColor = cardBgColor.split('url(')[0].trim();
    }

    if (cardBgColor) {
      card.style.setProperty('background-color', cardBgColor, 'important');
    } else {
      card.style.removeProperty('background-color');
      card.style.backgroundColor = '';
    }

    if (n.bgImage) {
      const applyBgImage = (urlStr) => {
        let safeUrl = urlStr;
        if (typeof urlStr === 'string' && !urlStr.trim().startsWith('url(')) {
          safeUrl = `url(${JSON.stringify(urlStr)})`;
        }
        card.style.setProperty('background-image', safeUrl, 'important');
        card.style.setProperty('background-size', 'cover', 'important');
        card.style.setProperty('background-position', 'center', 'important');
        card.style.setProperty('background-repeat', 'no-repeat', 'important');
      };

      if (typeof n.bgImage === 'string' && n.bgImage.startsWith('asset://')) {
        const parts = n.bgImage.replace('asset://', '').split('/');
        if (parts.length === 2) {
          getAsset(parts[0], parts[1]).then(blob => {
            if (blob) {
              const url = URL.createObjectURL(blob);
              applyBgImage(url);
            }
          }).catch(() => {});
        }
      } else {
        applyBgImage(n.bgImage);
      }
    } else {
      card.style.removeProperty('background-image');
      card.style.removeProperty('background-size');
      card.style.removeProperty('background-position');
      card.style.removeProperty('background-repeat');
      card.style.backgroundImage = '';
      card.style.backgroundSize = '';
      card.style.backgroundPosition = '';
      card.style.backgroundRepeat = '';
    }

    if (n.textColor) {
      card.style.setProperty('color', n.textColor, 'important');
    } else if (n.bgColor) {
      const dark = isDarkColor(n.bgColor);
      card.style.setProperty('color', dark ? '#f5f5f5' : '#222222', 'important');
    } else {
      card.style.removeProperty('color');
      card.style.color = '';
    }
    
    const temp = document.createElement('div');
    if (n.content) {
      temp.innerHTML = sanitizeNoteHTML(n.content);
    }
    
    const allImgs = Array.from(temp.querySelectorAll('img'));
    const stickerImgs = allImgs.filter(isStickerImg);
    const mainImgs = allImgs.filter(img => !isStickerImg(img));
    
    // Header containing ONLY the Title
    const parsedT = cleanAndParseTitle(n.title || '');
    const title = document.createElement('div');
    title.className = 'note-title';
    title.textContent = parsedT.text || 'Sin título';
    if (n.titleFont) title.style.fontFamily = n.titleFont; else title.style.fontFamily = '';
    if (n.titleColor) title.style.color = n.titleColor; else title.style.color = '';
    
    card.appendChild(title);
    
    // Text preview (remove all img tags from temp copy)
    temp.querySelectorAll('img').forEach(img => img.remove());
    
    const body = document.createElement('div');
    body.className = 'note-body preview';
    const textOnly = (temp.textContent || '').trim();
    if (textOnly) {
      body.innerHTML = temp.innerHTML;
    } else if (n.snippet && n.snippet.trim()) {
      const snip = n.snippet.trim();
      body.textContent = (snip.length > 160) ? snip.substring(0, 160) + '...' : snip;
    } else {
      body.textContent = '';
    }
    card.appendChild(body);
    
    // Single Representative Visual Preview (ONLY 1 visual element max per card)
    let repImg = null;
    let isStickerPreview = false;
    let isTemplatePreview = false;

    if (mainImgs.length > 0) {
      repImg = mainImgs[0];
      const cls = (repImg.className || '').toLowerCase();
      const alt = (repImg.getAttribute('alt') || '').toLowerCase();
      const store = (repImg.getAttribute('data-asset-store') || '').toLowerCase();
      const base = repImg.getAttribute('data-template-base');
      const srcStr = (repImg.getAttribute('src') || repImg.src || '').toLowerCase();
      if (cls.includes('template') || store === 'templates' || alt.includes('plantilla') || base || srcStr.includes('template')) {
        isTemplatePreview = true;
      }
    } else if (stickerImgs.length > 0) {
      repImg = stickerImgs[0];
      isStickerPreview = true;
    }

    if (repImg) {
      const thumb = document.createElement('img');
      let imgClass = 'note-thumb small card-main-image';
      if (isStickerPreview) {
        imgClass += ' sticker-preview';
      } else if (isTemplatePreview) {
        imgClass += ' template-preview';
      }
      thumb.className = imgClass;
      thumb.alt = isTemplatePreview ? 'Plantilla de la nota' : (isStickerPreview ? 'Sticker de la nota' : 'Vista previa de la nota');
      
      let src = repImg.getAttribute('src') || repImg.src || '';
      let assetStore = repImg.getAttribute('data-asset-store');
      let assetId = repImg.getAttribute('data-asset-id');

      if (src.startsWith('asset://')) {
        const parts = src.replace('asset://', '').split('/');
        if (parts.length === 2) {
          assetStore = parts[0];
          assetId = parts[1];
        }
      }

      if (!assetStore) {
        if (isTemplatePreview) assetStore = 'templates';
        else if (isStickerPreview) assetStore = 'stickers';
        else assetStore = 'images';
      }

      thumb.onerror = () => {
        if (n.hasThumbnail) {
          getAsset('thumbnails', n.id).then(blob => {
            if (blob) {
              thumb.src = URL.createObjectURL(blob);
              thumb.onerror = () => { thumb.style.display = 'none'; };
            } else {
              thumb.style.display = 'none';
            }
          }).catch(() => { thumb.style.display = 'none'; });
        } else {
          thumb.style.display = 'none';
        }
      };

      if (src && (src.startsWith('data:') || src.startsWith('blob:') || src.startsWith('http:') || src.startsWith('https:') || src.startsWith('/'))) {
        thumb.src = src;
      } else if (assetId) {
        getAsset(assetStore, assetId).then(blob => {
          if (blob) {
            thumb.src = URL.createObjectURL(blob);
          } else if (n.hasThumbnail) {
            getAsset('thumbnails', n.id).then(tBlob => {
              if (tBlob) thumb.src = URL.createObjectURL(tBlob);
              else thumb.style.display = 'none';
            }).catch(() => { thumb.style.display = 'none'; });
          } else {
            const baseSrc = repImg.getAttribute('data-template-base');
            if (baseSrc && (baseSrc.startsWith('data:') || baseSrc.startsWith('http') || baseSrc.startsWith('/'))) {
              thumb.src = baseSrc;
            } else {
              thumb.style.display = 'none';
            }
          }
        }).catch(() => {
          if (n.hasThumbnail) {
            getAsset('thumbnails', n.id).then(tBlob => {
              if (tBlob) thumb.src = URL.createObjectURL(tBlob);
              else thumb.style.display = 'none';
            }).catch(() => { thumb.style.display = 'none'; });
          } else {
            thumb.style.display = 'none';
          }
        });
      } else if (n.hasThumbnail) {
        getAsset('thumbnails', n.id).then(blob => {
          if (blob) thumb.src = URL.createObjectURL(blob);
          else thumb.style.display = 'none';
        }).catch(() => { thumb.style.display = 'none'; });
      } else {
        const baseSrc = repImg.getAttribute('data-template-base');
        if (baseSrc && (baseSrc.startsWith('data:') || baseSrc.startsWith('http') || baseSrc.startsWith('/'))) {
          thumb.src = baseSrc;
        } else {
          thumb.style.display = 'none';
        }
      }

      card.appendChild(thumb);
    } else if (n.hasThumbnail) {
      const thumb = document.createElement('img');
      thumb.className = 'note-thumb small card-main-image';
      thumb.alt = 'Vista previa de la nota';
      thumb.onerror = () => { thumb.style.display = 'none'; };
      card.appendChild(thumb);
      getAsset('thumbnails', n.id).then(blob => {
        if (blob) thumb.src = URL.createObjectURL(blob);
        else thumb.style.display = 'none';
      }).catch(e => { thumb.style.display = 'none'; });
    }
    
    // Meta (Date)
    const meta = document.createElement('div');
    meta.className = 'note-meta';
    const localeTag = options.localeTag || (typeof window.getLocaleTag === 'function' ? window.getLocaleTag() : 'es-ES');
    meta.textContent = new Date(n.updated || Date.now()).toLocaleString(localeTag);
    card.appendChild(meta);
    

  }

  // --- Expose API ---
  window.DigitalNotesDB = {
    init,
    getStore,
    getAll,
    get,
    put,
    deleteRecord,
    compressImageBlob,
    dataURLtoBlob,
    saveAsset,
    getAsset,
    deleteAsset,
    hydrateNoteHTML,
    dehydrateNoteHTML,
    saveNoteThumbnail,
    deleteNote,
    exportFullBackup,
    importFullBackup,
    clearAllData,
    sanitizeNoteHTML,
    cleanAndParseTitle,
    capitalizeFirstLetter,
    validateBackupJSON,
    validateAssetFile,
    safeSetLocalStorage,
    safeGetLocalStorage,
    renderNoteCardContents
  };

})(window);
