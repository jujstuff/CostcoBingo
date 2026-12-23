import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getDatabase,
  ref,
  set,
  get,
  update,
  onValue,
  child
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";

const firebaseConfig = window.firebaseConfig;

const MAX_PLAYERS = 4;

const COSTCO_ITEMS = [
  "$1.50 Hot Dog Combo",
  "Rotisserie Chicken",
  "Free Sample Cart",
  "Flatbed Cart",
  "Receipt Highlighter",
  "Berry Sundae",
  "Executive Pitch",
  "Kirkland Paper Towels",
  "Giant Muffin Pack",
  "Croissant Box",
  "Pumpkin Pie",
  "Chicken Bake",
  "Pizza Slice",
  "Tire Center Line",
  "Sample Cup Trash Can",
  "Bulk Olive Oil",
  "5lb Cheese Block",
  "Seasonal Display",
  "Book Table",
  "Tv Wall",
  "Spilled Sample",
  "Cart Jam at Entrance",
  "Self-Checkout Helper",
  "Membership Card Check",
  "Frozen Berries",
  "Ramen Wall",
  "Giant Teddy Bear",
  "Mattress Display",
  "Optical / Hearing Aid",
  "Car Battery Rack",
  "Organic Eggs",
  "Pesto Jar",
  "Chocolate Almonds",
  "Return Line",
  "Parking Lot Cart Corral"
];

const app = initializeApp(firebaseConfig);
const db = getDatabase(app);

const els = {
  nameInput: document.getElementById("playerName"),
  modeSelect: document.getElementById("modeSelect"),
  hostBtn: document.getElementById("hostBtn"),
  copyLinkBtn: document.getElementById("copyLinkBtn"),
  statusText: document.getElementById("statusText"),
  roomCodeText: document.getElementById("roomCodeText"),
  scoreboard: document.getElementById("scoreboard"),
  board: document.getElementById("board"),
  winBanner: document.getElementById("winBanner")
};

let playerId = localStorage.getItem("costcoBingoPlayerId");
if (!playerId) {
  playerId = "p_" + crypto.randomUUID().slice(0, 8);
  localStorage.setItem("costcoBingoPlayerId", playerId);
}

let currentRoom = null;
let localPlayer = null;
let unsubscribeRoom = null;
let unsubscribePlayers = null;

function randomCode(len = 6) {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < len; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function generateBoard() {
  const pool = [...COSTCO_ITEMS];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const picked = pool.slice(0, 24);
  picked.splice(12, 0, "FREE SPACE");
  return picked;
}

function checkWin(marked, mode) {
  const has = (idx) => idx === 12 || marked.includes(idx);
  const lines = [
    [0, 1, 2, 3, 4], [5, 6, 7, 8, 9], [10, 11, 12, 13, 14], [15, 16, 17, 18, 19], [20, 21, 22, 23, 24],
    [0, 5, 10, 15, 20], [1, 6, 11, 16, 21], [2, 7, 12, 17, 22], [3, 8, 13, 18, 23], [4, 9, 14, 19, 24],
    [0, 6, 12, 18, 24], [4, 8, 12, 16, 20]
  ];

  if (mode === "corners") {
    return [0, 4, 20, 24].every(has);
  }
  if (mode === "plus") {
    return [2, 7, 12, 17, 22, 10, 11, 13, 14].every(has);
  }
  if (mode === "blackout") {
    return Array.from({ length: 25 }, (_, i) => i).every(has);
  }
  return lines.some((line) => line.every(has));
}

function setRoomInUrl(code) {
  const url = new URL(window.location.href);
  url.searchParams.set("room", code);
  window.history.replaceState({}, "", url.toString());
}

function renderScoreboard(playersObj = {}) {
  const entries = Object.entries(playersObj).slice(0, MAX_PLAYERS);
  els.scoreboard.innerHTML = "";

  for (let i = 0; i < MAX_PLAYERS; i++) {
    const slot = document.createElement("div");
    slot.className = "player-slot";
    if (!entries[i]) {
      slot.innerHTML = `<div class="player-name">Open slot</div><div class="player-meta">Waiting...</div>`;
    } else {
      const [id, p] = entries[i];
      if (p.won) slot.classList.add("won");
      const markedCount = Array.isArray(p.marked) ? p.marked.length : 0;
      const tag = id === playerId ? " (You)" : "";
      slot.innerHTML = `
        <div class="player-name">${escapeHtml(p.name || "Player")}${tag}</div>
        <div class="player-meta">${markedCount}/25 marked${p.won ? " · BINGO!" : ""}</div>
      `;
    }
    els.scoreboard.appendChild(slot);
  }
}

function renderBoard(player) {
  els.board.innerHTML = "";
  if (!player || !Array.isArray(player.board)) return;

  const marked = new Set(Array.isArray(player.marked) ? player.marked : []);
  marked.add(12);

  player.board.forEach((label, idx) => {
    const tile = document.createElement("button");
    tile.type = "button";
    tile.className = "tile";
    if (idx === 12) tile.classList.add("free");
    if (marked.has(idx)) tile.classList.add("marked");
    tile.textContent = label;
    tile.addEventListener("click", () => toggleTile(idx));
    els.board.appendChild(tile);
  });
}

function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

async function toggleTile(idx) {
  if (!currentRoom || !localPlayer || idx === 12) return;
  const setMarked = new Set(Array.isArray(localPlayer.marked) ? localPlayer.marked : []);
  setMarked.add(12);
  if (setMarked.has(idx)) {
    setMarked.delete(idx);
  } else {
    setMarked.add(idx);
  }
  const nextMarked = [...setMarked].sort((a, b) => a - b);
  const mode = els.modeSelect.value;
  const won = checkWin(nextMarked, mode);

  await update(ref(db, `rooms/${currentRoom}/players/${playerId}`), {
    marked: nextMarked,
    won
  });
}

async function createRoom() {
  els.hostBtn.disabled = true;
  try {
    const code = randomCode(6);
    const mode = els.modeSelect.value;
    const name = (els.nameInput.value || "Host").trim().slice(0, 18);

    await set(ref(db, `rooms/${code}`), {
      mode,
      createdAt: Date.now()
    });

    await set(ref(db, `rooms/${code}/players/${playerId}`), {
      name,
      board: generateBoard(),
      marked: [12],
      won: false
    });

    setRoomInUrl(code);
    connectToRoom(code);
  } finally {
    els.hostBtn.disabled = false;
  }
}

async function connectToRoom(code) {
  currentRoom = code.toUpperCase();
  els.roomCodeText.textContent = `Room: ${currentRoom}`;

  if (unsubscribeRoom) unsubscribeRoom();
  if (unsubscribePlayers) unsubscribePlayers();

  const roomRef = ref(db, `rooms/${currentRoom}`);
  const snap = await get(roomRef);
  if (!snap.exists()) {
    els.statusText.textContent = "Room not found. Click New Round (Host) to start one.";
    return;
  }

  const playersSnap = await get(child(roomRef, "players"));
  const existingPlayers = playersSnap.val() || {};
  const playerIds = Object.keys(existingPlayers);
  const isMember = playerIds.includes(playerId);

  if (!isMember && playerIds.length >= MAX_PLAYERS) {
    els.statusText.textContent = "Room full (4/4 players).";
  } else if (!isMember) {
    const name = (els.nameInput.value || `Player ${playerIds.length + 1}`).trim().slice(0, 18);
    await set(ref(db, `rooms/${currentRoom}/players/${playerId}`), {
      name,
      board: generateBoard(),
      marked: [12],
      won: false
    });
  }

  unsubscribeRoom = onValue(child(roomRef, "mode"), (modeSnap) => {
    const mode = modeSnap.val() || "traditional";
    els.modeSelect.value = mode;
    if (localPlayer) {
      const won = checkWin(localPlayer.marked || [12], mode);
      els.winBanner.classList.toggle("show", won);
    }
  });

  unsubscribePlayers = onValue(child(roomRef, "players"), (pSnap) => {
    const playersObj = pSnap.val() || {};
    renderScoreboard(playersObj);
    localPlayer = playersObj[playerId] || null;
    if (localPlayer) {
      renderBoard(localPlayer);
      els.winBanner.classList.toggle("show", Boolean(localPlayer.won));
      els.statusText.textContent = `Connected (${Object.keys(playersObj).length}/${MAX_PLAYERS} players)`;
    }
  });
}

els.hostBtn.addEventListener("click", createRoom);

els.modeSelect.addEventListener("change", async () => {
  if (!currentRoom) return;
  await update(ref(db, `rooms/${currentRoom}`), { mode: els.modeSelect.value });
});

els.nameInput.addEventListener("change", async () => {
  if (!currentRoom || !localPlayer) return;
  const name = (els.nameInput.value || "Player").trim().slice(0, 18);
  await update(ref(db, `rooms/${currentRoom}/players/${playerId}`), { name });
});

els.copyLinkBtn.addEventListener("click", async () => {
  if (!currentRoom) return;
  const url = new URL(window.location.href);
  url.searchParams.set("room", currentRoom);
  await navigator.clipboard.writeText(url.toString());
  els.copyLinkBtn.textContent = "Copied!";
  setTimeout(() => {
    els.copyLinkBtn.textContent = "Copy Invite Link";
  }, 1500);
});

const initialRoom = new URL(window.location.href).searchParams.get("room");
if (initialRoom) {
  connectToRoom(initialRoom);
} else {
  renderScoreboard({});
  els.statusText.textContent = "Ready — click New Round (Host) to start a 4-player room.";
}