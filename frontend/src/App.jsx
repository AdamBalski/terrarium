import React, { useEffect, useMemo, useRef, useState } from "react";

const apiUrl = path => new URL(`api/${path.replace(/^\/+/, "")}`, document.baseURI).toString();
const emptyState = { household: { name: "Our home", members: [] }, ingredients: [], recipes: [], folders: [], shoppingItems: [], trips: [], stores: [], events: [], plans: [] };
const entityCollections = { ingredients: "ingredients", recipes: "recipes", folders: "folders", shoppingItems: "shoppingItems", trips: "trips", stores: "stores", events: "events", plans: "plans" };
const entityKey = (type, item) => type === "plans" ? `${item.recipeId || ""}:${item.day || ""}` : String(item.id);
function changedEntities(previous, next) {
  const changes = [];
  if (JSON.stringify(previous.household) !== JSON.stringify(next.household)) changes.push({ type: "household", id: "main", value: next.household });
  for (const [type, collection] of Object.entries(entityCollections)) {
    const before = new Map((previous[collection] || []).map(item => [entityKey(type, item), item]));
    const after = new Map((next[collection] || []).map(item => [entityKey(type, item), item]));
    for (const [id, value] of after) if (JSON.stringify(before.get(id)) !== JSON.stringify(value)) changes.push({ type, id, value });
    for (const id of before.keys()) if (!after.has(id)) changes.push({ type, id, deleted: true });
  }
  return changes;
}
const menu = [["shopping", "Shopping list", "☷"], ["meal-plan", "Meal plan", "▦"], ["recipes", "Recipes", "▤"], ["ingredients", "Ingredients", "◇"], ["trips", "Shopping trips", "↗"], ["stores", "Stores", "⌖"], ["history", "History", "◷"]];
const uid = () => crypto.randomUUID();
const unitOptions = ["g", "ml", "tbsp", "tsp", "unit", ""];
function ingredientStorePosition(ingredients, ingredientId, storeId) {
  const byId = new Map(ingredients.map(item => [item.id, item]));
  const own = byId.get(ingredientId);
  if (!own || !storeId) return null;
  const valid = item => { const point = item?.storeLocations?.[storeId]; return Number.isFinite(point?.x) && Number.isFinite(point?.y) ? point : null; };
  const exact = valid(own); if (exact) return { ...exact, sourceIngredient: own };
  let parentId = own.parentId;
  while (parentId) { const parent = byId.get(parentId); if (!parent) break; const point = valid(parent); if (point) return { ...point, sourceIngredient: parent }; parentId = parent.parentId; }
  const queue = [{ item: own, depth: 0 }]; const visited = new Set([own.id]);
  while (queue.length) { const { item, depth } = queue.shift(); if (depth > 0) { const point = valid(item); if (point) return { ...point, sourceIngredient: item }; }
    ingredients.filter(child => child.parentId === item.id).sort((a,b)=>a.name.localeCompare(b.name)).forEach(child => { if (!visited.has(child.id)) { visited.add(child.id); queue.push({ item: child, depth: depth + 1 }); } });
  }
  return null;
}
function mapEndpointStyle(point) {
  const left=`${point.x}%`,top=`${point.y}%`;
  const edge=point.edge||[ [point.y,"top"], [100-point.x,"right"], [100-point.y,"bottom"], [point.x,"left"] ].sort((a,b)=>a[0]-b[0])[0][1];
  const transform=edge==="top"?"translate(-50%, 0)":edge==="bottom"?"translate(-50%, -100%)":edge==="left"?"translate(0, -50%)":"translate(-100%, -50%)";
  return {left,top,transform};
}
function formatAmount(amount, unit) { if (amount == null || amount === "") return ""; const shownUnit = unit === "unit" && Number(amount) !== 1 ? "units" : unit; return `${amount}${shownUnit ? ` ${shownUnit}` : ""}`; }
function localDateValue(date = new Date()) { const year=date.getFullYear(); const month=String(date.getMonth()+1).padStart(2,"0"); const day=String(date.getDate()).padStart(2,"0"); return `${year}-${month}-${day}`; }
function mondayOfWeek(date = new Date()) { const monday = new Date(date.getFullYear(),date.getMonth(),date.getDate(),12); monday.setDate(monday.getDate()-((monday.getDay()+6)%7)); return monday; }
function normalizePlanDay(value) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return value;
  const weekdays=["monday","tuesday","wednesday","thursday","friday","saturday","sunday"];
  const index=weekdays.findIndex(day=>day.startsWith(String(value).trim().toLowerCase().slice(0,3)));
  if(index<0)return value;
  const date=mondayOfWeek();date.setDate(date.getDate()+index);return localDateValue(date);
}
function planDateParts(value) {
  const normalized=normalizePlanDay(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(normalized))) {
    const [year,month,day]=normalized.split("-").map(Number);const date=new Date(year,month-1,day,12);const today=new Date();today.setHours(12,0,0,0);const daysFromToday=Math.round((date-today)/86400000);const weekday=date.toLocaleDateString(undefined,{weekday:"long"});const monthName=date.toLocaleDateString(undefined,{month:"long"});
    return {weekday:date.toLocaleDateString(undefined,{weekday:"short"}).toUpperCase(),date:date.toLocaleDateString(undefined,{month:"short",day:"numeric"}),full:daysFromToday>=0&&daysFromToday<=6?weekday:`${weekday}, ${date.getDate()} ${monthName}`};
  }
  return {weekday:String(normalized).slice(0,3).toUpperCase(),date:"",full:String(normalized)};
}
const calendarColors=["#d45d52","#4c78c2","#4d9368","#9866b3","#c18b2e","#328c91","#bb5b8a","#82943a"];
function pickDistinctCalendarColor(recipes,plans,recipeId) {
  const today=localDateValue();
  const plannedIds=new Set(plans.filter(plan=>normalizePlanDay(plan.day)>=today).map(plan=>plan.recipeId));
  const used=recipes.filter(recipe=>recipe.id!==recipeId&&plannedIds.has(recipe.id)&&/^#[0-9a-f]{6}$/i.test(recipe.calendarColor||"")).map(recipe=>recipe.calendarColor.toLowerCase());
  const distance=(first,second)=>{const a=[1,3,5].map(index=>parseInt(first.slice(index,index+2),16));const b=[1,3,5].map(index=>parseInt(second.slice(index,index+2),16));return Math.sqrt(a.reduce((total,value,index)=>total+(value-b[index])**2,0));};
  return calendarColors.reduce((best,candidate)=>{const score=used.length?Math.min(...used.map(color=>distance(candidate,color))):Infinity;return score>best.score?{color:candidate,score}:{...best};},{color:calendarColors[0],score:-1}).color;
}

export default function App() {
  const [data, setData] = useState(emptyState);
  const [preferences, setPreferences] = useState({ mealPlanExtraWeeks: 0 });
  const [user, setUser] = useState(null);
  const [page, setPage] = useState("shopping");
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState("");
  const [modal, setModal] = useState("");
  const [activeRecipe, setActiveRecipe] = useState(null);
  const [editingPlannedRecipe, setEditingPlannedRecipe] = useState(null);
  const [editingIngredient, setEditingIngredient] = useState(null);
  const [ingredientSeedName, setIngredientSeedName] = useState("");
  const [ingredientReturnModal, setIngredientReturnModal] = useState("");
  const [search, setSearch] = useState("");
  const [draftIngredientId, setDraftIngredientId] = useState("");
  const [draftAmount, setDraftAmount] = useState("");
  const [draftUnit, setDraftUnit] = useState("");
  const [draftNotes, setDraftNotes] = useState("");
  const [draftFolderId, setDraftFolderId] = useState("");
  const [scale, setScale] = useState(2);
  const [buyAmounts, setBuyAmounts] = useState({});
  const [recipeSelection, setRecipeSelection] = useState([]);
  const [days, setDays] = useState([]);
  const [tripName, setTripName] = useState("Weekly shop");
  const [tripStore, setTripStore] = useState("");
  const [tripSelection, setTripSelection] = useState([]);
  const [tripTargetId, setTripTargetId] = useState("");
  const [historyIngredient, setHistoryIngredient] = useState(null);
  const entityEtagsRef = useRef({});
  const saveQueueRef = useRef(Promise.resolve());
  const pendingWritesRef = useRef(0);
  const dataRef = useRef(data);
  dataRef.current = data;

  function installServerState(state) {
    entityEtagsRef.current = state.entityEtags || {};
    delete state.entityEtags;
    dataRef.current = state;
    setData(state);
  }

  useEffect(() => { (async () => { try { const account = await fetch(apiUrl("auth/me")); if (account.ok) { setUser(await account.json()); const [stateResponse,prefsResponse]=await Promise.all([fetch(apiUrl("state")),fetch(apiUrl("preferences"))]); if (stateResponse.ok) installServerState(await stateResponse.json()); if (prefsResponse.ok) setPreferences(await prefsResponse.json()); } } catch {} finally { setLoading(false); } })(); }, []);
  useEffect(() => { if (!toast) return; const id = setTimeout(() => setToast(""), 2600); return () => clearTimeout(id); }, [toast]);
  useEffect(() => {
    if (!user) return;
    const url = new URL(apiUrl("changes"));
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    let socket;
    let reconnectTimer;
    let stopped = false;
    const refresh = async () => {
      if (pendingWritesRef.current) return;
      const response = await fetch(apiUrl("state"));
      if (response.ok) installServerState(await response.json());
    };
    const connect = () => {
      if (stopped) return;
      socket = new WebSocket(url);
      socket.onopen = () => { saveQueueRef.current = saveQueueRef.current.then(refresh).catch(() => {}); };
      socket.onmessage = message => {
        let payload;
        try { payload = JSON.parse(message.data); } catch { return; }
        if (payload.type !== "entity-change") return;
        saveQueueRef.current = saveQueueRef.current.then(refresh).catch(() => {});
      };
      socket.onclose = () => { if (!stopped) reconnectTimer = setTimeout(connect, 1500); };
    };
    connect();
    return () => { stopped = true; clearTimeout(reconnectTimer); socket?.close(); };
  }, [user]);
  async function save(next, message) {
    const previous = dataRef.current;
    const changes = changedEntities(previous, next);
    dataRef.current = next;
    setData(next);
    if (!changes.length) { if (message) setToast(message); return; }
    pendingWritesRef.current += 1;
    const operation = saveQueueRef.current.then(async () => {
      const prepared = changes.map(change => ({ ...change, etag: entityEtagsRef.current?.[change.type]?.[change.id] ?? null }));
      const response = await fetch(apiUrl("entity-batch"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ changes: prepared }) });
      if (response.status === 412) {
        const fresh = await fetch(apiUrl("state"));
        if (fresh.ok) installServerState(await fresh.json());
        setToast("Someone changed this item. I refreshed the latest data; please retry your edit.");
        return;
      }
      if (!response.ok) throw new Error("save failed");
      const result = await response.json();
      entityEtagsRef.current = result.entityEtags || entityEtagsRef.current;
      if (message) setToast(message);
    }).catch(() => setToast("Could not save changes")).finally(() => { pendingWritesRef.current = Math.max(0, pendingWritesRef.current - 1); });
    saveQueueRef.current = operation;
    await operation;
  }
  function event(next, name, detail, ingredientId = null) { next.events = [{ id: uid(), name, detail, ingredientId, at: new Date().toISOString() }, ...(next.events || [])]; return next; }
  async function savePreferences(nextPreferences) { setPreferences(nextPreferences); const response=await fetch(apiUrl("preferences"),{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify(nextPreferences)}); if(!response.ok)setToast("Could not save your preferences"); }
  async function signIn(name, password) {
    const response = await fetch(apiUrl("auth/login"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: name.toLowerCase(), password }) });
    if (!response.ok) { const result=await response.json().catch(()=>({})); if(result.detail?.code==="login_not_allowed")return "login_not_allowed"; setToast("Check your username and password"); return false; }
    const account = await response.json(); setUser(account); setPage("shopping"); const [saved,prefs]=await Promise.all([fetch(apiUrl("state")),fetch(apiUrl("preferences"))]); if (saved.ok) installServerState(await saved.json()); if(prefs.ok)setPreferences(await prefs.json()); setToast(`Welcome home, ${account.displayName}`); return true;
  }
  async function signUp(name, password, displayName) {
    const response = await fetch(apiUrl("auth/signup"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: name, password, display_name: displayName }) });
    if (!response.ok) {
      const result = await response.json().catch(() => ({}));
      const detail = result.detail;
      const error = typeof detail === "string" ? detail : Array.isArray(detail) ? detail.map(issue => issue.msg).filter(Boolean).join(" ") : "Could not create account. Please try again.";
      return { error };
    }
    return { pendingLogin: true };
  }
  const activeTrip = data.trips.find(t => !t.completedAt);
  const activeTripItemIds = new Set(data.trips.filter(trip => !trip.completedAt).flatMap(trip => trip.itemIds || []));
  const unassignedTripItems = data.shoppingItems.filter(item => !activeTripItemIds.has(item.id));
  const filteredIngredients = useMemo(() => data.ingredients.filter(i => i.name.toLowerCase().includes(search.toLowerCase())), [data.ingredients, search]);

  function toggleShopping(id) {
    const item = data.shoppingItems.find(x => x.id === id);
    const checked = !item.checked;
    const next = structuredClone(data);
    next.shoppingItems = next.shoppingItems.map(x => x.id === id ? { ...x, checked } : x);
    event(next, checked ? "Bought" : "Unmarked as picked up", item.name, item.ingredientId);
    save(next);
  }
  function addManualItem() {
    const ingredient = data.ingredients.find(item => item.id === draftIngredientId);
    if (!ingredient) { setToast("Choose an ingredient first"); return; }
    const folder = data.folders.find(item => item.id === draftFolderId);
    if (!folder) { setToast("Choose a folder first"); return; }
    const next = structuredClone(data);
    const unit = draftUnit;
    next.shoppingItems.unshift({ id: uid(), ingredientId: ingredient.id, name: ingredient.name, amount: unit && draftAmount !== "" ? Number(draftAmount) : null, unit, notes: draftNotes.trim(), folderId: folder.id, checked: false, staple: ingredient.staple, source: "manual" });
    event(next, "Added to shopping list", `${ingredient.name} · ${folder.name}`, ingredient.id);
    save(next, `${ingredient.name} added`); setDraftIngredientId(""); setDraftAmount(""); setDraftUnit(""); setDraftNotes("");
  }
  function createFolder(rawName) {
    const name = rawName.trim().replace(/\s+/g, " ");
    if (!name) return null;
    const existing = data.folders.find(folder => folder.name.toLowerCase() === name.toLowerCase());
    if (existing) return existing;
    const next = structuredClone(data);
    const folder = { id: uid(), name, autoClean: true };
    next.folders.push(folder);
    event(next, "Shopping folder created", name);
    save(next, `${name} folder created`);
    return folder;
  }
  function updateFolder(id, changes) { const next = structuredClone(data); next.folders = next.folders.map(folder => folder.id === id ? { ...folder, ...changes } : folder); save(next); }
  function moveFolder(id, direction) { const next = structuredClone(data); const index = next.folders.findIndex(folder => folder.id === id); const target = index + direction; if (index < 0 || target < 0 || target >= next.folders.length) return; [next.folders[index], next.folders[target]] = [next.folders[target], next.folders[index]]; save(next); }
  function cleanEmptyFolders(next, removedItems) {
    const candidates = new Set(removedItems.map(item => item.folderId).filter(Boolean));
    next.folders = next.folders.filter(folder => !candidates.has(folder.id) || !folder.autoClean || next.shoppingItems.some(item => item.folderId === folder.id));
  }
  function addIngredientDefinition(rawName) {
    const name = rawName.trim().replace(/\s+/g, " ");
    if (!name) return null;
    const existing = data.ingredients.find(item => item.name.toLowerCase() === name.toLowerCase());
    if (existing) return existing;
    const next = structuredClone(data);
    const ingredient = { id: uid(), name, defaultUnit: "", parentId: null, staple: false, storeLocations: {} };
    next.ingredients.push(ingredient);
    event(next, "Ingredient added", name, ingredient.id);
    save(next, `${name} added to ingredients`);
    return ingredient;
  }
  function openAddItem() { setDraftIngredientId(""); setDraftAmount(""); setDraftUnit(""); setDraftNotes(""); setDraftFolderId(data.folders.find(folder => folder.name.toLowerCase() === "general")?.id || data.folders[0]?.id || ""); setModal("add-item"); }
  function openRecipe(recipe) { setActiveRecipe(recipe); setScale(recipe.servings); setBuyAmounts(Object.fromEntries(recipe.ingredients.filter(row => row.amount != null).map(row => [row.ingredientId, Math.round(row.amount * 100) / 100]))); setRecipeSelection(recipe.ingredients.filter(row => !data.ingredients.find(i => i.id === row.ingredientId)?.staple).map(row => row.ingredientId)); setDays([]); setModal("recipe"); }
  function addRecipeToList() {
    const next = structuredClone(data); const recipe = activeRecipe;
    if (!recipeSelection.length) { setToast("Choose at least one ingredient to add"); return; }
    const plannedRecipe=next.recipes.find(item=>item.id===recipe.id);
    if(plannedRecipe&&!plannedRecipe.calendarColor)plannedRecipe.calendarColor=pickDistinctCalendarColor(next.recipes,next.plans,recipe.id);
    for (const planDay of new Set(days.map(normalizePlanDay))) {
      const duplicate = next.plans.find(p => p.recipeId === recipe.id && normalizePlanDay(p.day) === planDay);
      if (!duplicate) next.plans.push({ day: planDay, recipeId: recipe.id, servings: Number(scale) });
    }
    const folderName = recipe.name;
    let folder = next.folders.find(item => item.name.toLowerCase() === folderName.toLowerCase());
    if (!folder) { folder = { id: uid(), name: folderName, autoClean: true }; next.folders.push(folder); }
    const removedItems = [];
    for (const row of recipe.ingredients) {
      if (!recipeSelection.includes(row.ingredientId)) continue;
      const ingredient = next.ingredients.find(i => i.id === row.ingredientId); if (!ingredient) continue;
      const required = row.amount == null ? null : Math.round((row.amount * Number(scale) / recipe.servings) * 100) / 100;
      const requested = buyAmounts[ingredient.id];
      const amount = required == null || requested === "" ? null : Math.max(0, Math.round(Number(requested ?? required) * 100) / 100);
      const already = next.shoppingItems.find(i => i.folderId === folder.id && i.ingredientId === ingredient.id);
      if (amount === 0) { if (already) { removedItems.push(already); next.shoppingItems = next.shoppingItems.filter(i => i.id !== already.id); event(next, "Removed from shopping list", `${ingredient.name} · already at home`, ingredient.id); } continue; }
      const recipeNote=(row.notes||"").trim();
      if (already) { already.amount = amount; already.unit = row.unit; if(recipeNote&&!already.notes?.includes(recipeNote))already.notes=[already.notes,recipeNote].filter(Boolean).join(" · "); }
      else next.shoppingItems.push({ id: uid(), ingredientId: ingredient.id, name: ingredient.name, amount, unit: row.unit, notes: recipeNote, folderId: folder.id, checked: false, staple: ingredient.staple, source: "recipe" });
      event(next, "Added to shopping list", `${ingredient.name} · ${folder.name} · ${days.map(day => planDateParts(day).full).join(", ")}`, ingredient.id);
    }
    cleanEmptyFolders(next, removedItems);
    save(next, `Ingredients for ${recipe.name} added`); setModal(""); setPage("shopping");
  }
  function updateItem(id, changes) { const next = structuredClone(data); next.shoppingItems = next.shoppingItems.map(i => i.id === id ? { ...i, ...changes } : i); save(next); }
  function editShoppingItem(id, changes) {
    const next = structuredClone(data); const item=next.shoppingItems.find(entry=>entry.id===id); if(!item)return;
    const oldFolderId=item.folderId; const oldTrip=next.trips.find(trip=>!trip.completedAt&&trip.itemIds.includes(id));
    item.folderId=changes.folderId; if(Object.hasOwn(changes,"notes"))item.notes=(changes.notes||"").trim();
    next.trips=next.trips.map(trip=>trip.completedAt?trip:{...trip,itemIds:trip.itemIds.filter(itemId=>itemId!==id)});
    const newTrip=next.trips.find(trip=>trip.id===changes.tripId&&!trip.completedAt); if(newTrip)newTrip.itemIds.push(id);
    if(oldFolderId!==item.folderId)cleanEmptyFolders(next,[{folderId:oldFolderId}]);
    if(oldFolderId!==item.folderId)event(next,"Shopping item moved",`${item.name} · ${next.folders.find(folder=>folder.id===item.folderId)?.name||"Folder"}`,item.ingredientId);
    if(oldTrip?.id!==newTrip?.id)event(next,newTrip?"Added to shopping trip":"Removed from shopping trip",`${item.name}${newTrip?` · ${newTrip.name}`:""}`,item.ingredientId);
    save(next,"Shopping item updated");
  }
  function removeShoppingItem(id) { const next = structuredClone(data); const item = next.shoppingItems.find(i => i.id === id); next.shoppingItems = next.shoppingItems.filter(i => i.id !== id); next.trips = next.trips.map(trip => trip.completedAt ? trip : { ...trip, itemIds: trip.itemIds.filter(itemId => itemId !== id) }); cleanEmptyFolders(next, [item]); event(next, "Removed from shopping list", item.name, item.ingredientId); save(next, `${item.name} removed`); }
  function openTripPlanner(targetTrip = null) { setTripTargetId(targetTrip?.id || ""); setTripName(targetTrip?.name || "Weekly shop"); setTripStore(targetTrip?.storeId || data.stores[0]?.id || ""); setTripSelection([]); setModal("trip"); }
  function createTrip() {
    const selected = data.shoppingItems.filter(item => tripSelection.includes(item.id) && !activeTripItemIds.has(item.id));
    if (!selected.length) { setToast("Choose at least one unassigned item"); return; }
    const next = structuredClone(data); const target = tripTargetId && next.trips.find(trip => trip.id === tripTargetId && !trip.completedAt);
    if (target) {
      target.itemIds = [...new Set([...target.itemIds, ...selected.map(item => item.id)])];
      event(next, "Items added to shopping trip", `${target.name} · ${selected.length} items`);
      save(next, `${selected.length} items added to ${target.name}`);
    } else {
      const trip = { id: uid(), name: tripName.trim() || "Shopping trip", storeId: tripStore || (next.stores[0]?.id ?? ""), itemIds: selected.map(item => item.id), completedIds: [], createdAt: new Date().toISOString() };
      next.trips.unshift(trip); event(next, "Shopping trip created", `${trip.name} · ${selected.length} items`); save(next, "Trip is ready"); setPage("trips");
    }
    setModal(""); setTripSelection([]); setTripTargetId("");
  }
  function toggleTripItem(tripId, itemId) {
    const next = structuredClone(data); const trip = next.trips.find(t => t.id === tripId); const item = next.shoppingItems.find(i => i.id === itemId);
    if (!trip || trip.completedAt || !trip.itemIds.includes(itemId) || !item) return;
    item.checked = !item.checked; event(next, item.checked ? "Bought" : "Unmarked as picked up", item.name, item.ingredientId); save(next);
  }
  function removeTripItem(tripId, itemId) {
    const next = structuredClone(data); const trip = next.trips.find(t => t.id === tripId);
    if (!trip || trip.completedAt) return;
    trip.itemIds = trip.itemIds.filter(id => id !== itemId);
    event(next, "Removed from shopping trip", `${next.shoppingItems.find(item => item.id === itemId)?.name || "Item"} · ${trip.name}`, next.shoppingItems.find(item => item.id === itemId)?.ingredientId || null);
    save(next, "Item removed from trip");
  }
  function completeTrip(trip) {
    const next = structuredClone(data); const current = next.trips.find(t => t.id === trip.id);
    const bought = new Set(current.itemIds.filter(id => next.shoppingItems.find(item => item.id === id)?.checked));
    current.completedIds = [...bought];
    current.missedItems = current.itemIds.filter(id => !bought.has(id)).map(id => next.shoppingItems.find(i => i.id === id)).filter(Boolean).map(item => ({ ...item, folderName: next.folders.find(folder => folder.id === item.folderId)?.name || "General" }));
    current.completedAt = new Date().toISOString();
    const removedItems = next.shoppingItems.filter(i => current.itemIds.includes(i.id));
    next.shoppingItems = next.shoppingItems.filter(i => !current.itemIds.includes(i.id));
    cleanEmptyFolders(next, removedItems);
    for (const id of current.itemIds) { const item = next.shoppingItems.find(i => i.id === id) || data.shoppingItems.find(i => i.id === id); if (item) event(next, bought.has(id) ? "Bought and removed from shopping list" : "Removed from shopping list after trip", item.name, item.ingredientId); }
    event(next, "Shopping trip completed", `${trip.name} · ${bought.size} of ${trip.itemIds.length} items bought`); save(next, "Trip completed · list cleared");
  }
  function restoreMissedItems(trip) { const next = structuredClone(data); const saved = next.trips.find(t => t.id === trip.id); const existing = new Set(next.shoppingItems.map(i => i.id)); const restored = (saved.missedItems || []).filter(i => !existing.has(i.id)).map(snapshot => { let folder = next.folders.find(item => item.id === snapshot.folderId); if (!folder) { const name = snapshot.folderName || "General"; folder = next.folders.find(item => item.name.toLowerCase() === name.toLowerCase()); if (!folder) { folder = { id: uid(), name, autoClean: true }; next.folders.push(folder); } } const { folderName, ...item } = snapshot; return { ...item, folderId: folder.id, checked: false }; }); next.shoppingItems.unshift(...restored); saved.restoredAt = new Date().toISOString(); for (const item of restored) event(next, "Restored to shopping list", item.name, item.ingredientId); save(next, `${restored.length} items restored`); }
  function changeStaple(ingredient) {
    const next = structuredClone(data); const updated = !ingredient.staple;
    next.ingredients = next.ingredients.map(i => i.id === ingredient.id ? { ...i, staple: updated } : i);
    next.shoppingItems = next.shoppingItems.map(i => i.ingredientId === ingredient.id ? { ...i, staple: updated } : i);
    event(next, updated ? "Marked as staple" : "Removed staple status", ingredient.name, ingredient.id); save(next, `${ingredient.name} ${updated ? "is now" : "is no longer"} a staple`);
  }
  function openIngredientForm(ingredient = null, initialName = "", returnModal = "") { setEditingIngredient(ingredient); setIngredientSeedName(initialName); setIngredientReturnModal(returnModal); setModal("ingredient"); }
  function saveIngredient(draft) {
    const name = draft.name.trim().replace(/\s+/g, " ");
    if (!name) return false;
    let ancestorId=draft.parentId; const visited=new Set();
    while(ancestorId&&!visited.has(ancestorId)){if(ancestorId===editingIngredient?.id){setToast("An ingredient cannot be its own parent");return false;}visited.add(ancestorId);ancestorId=data.ingredients.find(item=>item.id===ancestorId)?.parentId||"";}
    const duplicate = data.ingredients.find(item => item.id !== editingIngredient?.id && item.name.toLowerCase() === name.toLowerCase());
    if (duplicate) { setToast(`“${duplicate.name}” is already in your ingredients`); return false; }
    const next = structuredClone(data);
    let createdIngredient = null;
    if (editingIngredient) {
      const ingredient = next.ingredients.find(item => item.id === editingIngredient.id);
      const previousName = ingredient.name;
      ingredient.name = name;
      ingredient.defaultUnit = draft.defaultUnit;
      ingredient.parentId = draft.parentId || null;
      next.shoppingItems = next.shoppingItems.map(item => item.ingredientId === ingredient.id ? { ...item, name } : item);
      event(next, "Ingredient updated", previousName === name ? name : `${previousName} → ${name}`, ingredient.id);
      save(next, `${name} updated`);
    } else {
      const ingredient = { id: uid(), name, defaultUnit: draft.defaultUnit, parentId: draft.parentId || null, staple: false, storeLocations: {} };
      next.ingredients.push(ingredient);
      createdIngredient = ingredient;
      event(next, "Ingredient added", name, ingredient.id);
      save(next, `${name} added to ingredients`);
    }
    if (!editingIngredient) setSearch(name);
    if (ingredientReturnModal === "add-item" && createdIngredient) { setDraftIngredientId(createdIngredient.id); setDraftUnit(createdIngredient.defaultUnit || ""); setDraftAmount(""); setModal("add-item"); }
    else setModal("");
    setEditingIngredient(null); setIngredientSeedName(""); setIngredientReturnModal("");
    return true;
  }
  function addRack(storeId) { const name = window.prompt("Rack name"); if (!name?.trim()) return; const next = structuredClone(data); const store = next.stores.find(s => s.id === storeId); store.aisleRects ||= store.aisles.map((rack,index)=>({name:rack,x:8+(index%3)*30,y:12+Math.floor(index/3)*32,w:23,h:16})); const rack = name.trim(); store.aisles.push(rack); store.aisleRects.push({ name: rack, x: 32, y: 39 + (store.aisleRects.length % 3) * 19, w: 29, h: 13 }); event(next, "Store rack added", `${store.name} · ${rack}`); save(next, "Rack added"); }
  function renameRack(storeId, index, name) { const next = structuredClone(data); const store = next.stores.find(s => s.id === storeId); const racks = initialRackRects(store); if (!racks[index] || !name.trim()) return; const oldName = racks[index].name; store.aisleRects = racks.map((rack, rackIndex) => rackIndex === index ? { ...rack, name: name.trim() } : rack); store.aisles = store.aisleRects.map(rack => rack.name); event(next, "Store rack renamed", `${store.name} · ${oldName} → ${name.trim()}`); save(next, "Rack renamed"); }
  function removeRack(storeId, index) { const next = structuredClone(data); const store = next.stores.find(s => s.id === storeId); const racks = initialRackRects(store); const rack = racks[index]; if (!rack) return; let removedAssignments = 0; next.ingredients = next.ingredients.map(ingredient => { const position = ingredient.storeLocations?.[storeId]; if (!pointIsOnRackEdge(position, rack)) return ingredient; const storeLocations = { ...ingredient.storeLocations }; delete storeLocations[storeId]; removedAssignments += 1; return { ...ingredient, storeLocations }; }); store.aisleRects = racks.filter((_, rackIndex) => rackIndex !== index); store.aisles = store.aisleRects.map(item => item.name); event(next, "Store rack removed", `${store.name} · ${rack.name}; ${removedAssignments} ingredient assignment(s) cleared`); save(next, `Rack removed${removedAssignments ? `; ${removedAssignments} ingredient assignment(s) cleared` : ""}`); }
  function updateStore(storeId, changes) { const next = structuredClone(data); const store = next.stores.find(s => s.id === storeId); Object.assign(store, changes); save(next); }
  function setStoreAvailability(ingredientId, storeId, available) { const next = structuredClone(data); next.ingredients = next.ingredients.map(i => { if (i.id !== ingredientId) return i; const storeLocations = { ...(i.storeLocations || {}) }; if (available) storeLocations[storeId] = storeLocations[storeId] || { x: null, y: null }; else delete storeLocations[storeId]; return { ...i, storeLocations }; }); save(next); }
  function setStoreIngredientPosition(ingredientId, storeId, point) { const next = structuredClone(data); const ingredient = next.ingredients.find(i => i.id === ingredientId); ingredient.storeLocations = { ...(ingredient.storeLocations || {}), [storeId]: point }; save(next); }
  function addHouseholdMember() { const name = window.prompt("Name of household member"); if (!name?.trim()) return; const next = structuredClone(data); if (next.household.members.some(member => member.toLowerCase() === name.trim().toLowerCase())) { setToast("That person is already in your household"); return; } next.household.members.push(name.trim()); event(next, "Household member added", `${name.trim()} joined the household`); save(next, `${name.trim()} added to your household`); }
  function addStore(store) { const next = structuredClone(data); next.stores.push({ ...store, id: uid(), address: "", aisles: [], aisleRects: [], captions: [] }); event(next, "Store added", store.name); save(next, "Store created"); setModal(""); }
  function editStore(store) { const name = window.prompt("Store name", store.name); if (!name?.trim()) return; const address = window.prompt("Store address", store.address || ""); if (address === null) return; const next = structuredClone(data); const updated = next.stores.find(s => s.id === store.id); updated.name = name.trim(); updated.address = address.trim(); event(next, "Store details updated", updated.name); save(next, "Store details saved"); }
  function addRecipe(recipe) { const next = structuredClone(data); const saved = { ...recipe, id: uid() }; next.recipes.push(saved); event(next, "Recipe added", saved.name); save(next, `${saved.name} added to your recipes`); setModal(""); }
  function updateRecipe(id, recipe) { const next = structuredClone(data); const previous = next.recipes.find(item => item.id === id); const oldName = previous.name; Object.assign(previous, recipe); delete previous.time; event(next, "Recipe updated", oldName === previous.name ? previous.name : `${oldName} → ${previous.name}`); save(next, `${previous.name} updated`); setActiveRecipe(previous); setModal("recipe-details"); }
  function updatePlannedMeal(id, values) {
    const next = structuredClone(data);
    const recipe = next.recipes.find(item => item.id === id);
    if (!recipe) return;
    const oldName = recipe.name;
    recipe.servings = Number(values.servings);
    recipe.calendarColor = values.calendarColor;
    next.plans = next.plans.filter(plan => plan.recipeId !== id);
    for (const day of new Set(values.days.map(normalizePlanDay))) next.plans.push({ day: normalizePlanDay(day), recipeId: id, servings: Number(values.servings) });
    event(next, "Planned meal updated", oldName === recipe.name ? recipe.name : `${oldName} → ${recipe.name}`);
    save(next, `${recipe.name} updated`);
    setEditingPlannedRecipe(null);
    setModal("");
  }

  if (loading) return <div className="loading">Terrarium<span>Getting things ready…</span></div>;
  if (!user) return <Login onSignIn={signIn} onSignUp={signUp} />;
  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><span className="brand-icon">t</span><span>terrarium<small>HOME, IN ORDER</small></span></div>
      <div className="household-switch"><span className="house-icon">⌂</span><span><b>{data.household.name}</b><small>{data.household.members.length} members</small></span><span className="chevron">⌄</span></div>
      <div className="nav-caption">YOUR HOUSEHOLD</div>
      <nav>{menu.map(([key, label, icon]) => <button key={key} className={page === key ? "nav-item active" : "nav-item"} onClick={() => setPage(key)}><span className="nav-icon">{icon}</span>{label}{key === "shopping" && data.shoppingItems.length > 0 && <span className="nav-count">{data.shoppingItems.length}</span>}</button>)}</nav>
      <div className="sidebar-bottom"><div className="member-avatars">{data.household.members.slice(0,3).map((member,index) => <span key={member} title={member} className={`member-${index}`}>{member[0].toUpperCase()}</span>)}<button onClick={addHouseholdMember} aria-label="Add household member">＋</button></div><p>Home is better<br/>when shared.</p><button className="text-button" onClick={async () => { await fetch(apiUrl("auth/logout"), { method: "POST" }); setUser(null); }}>Sign out</button></div>
    </aside>
    <main className="main-area">
      <header className="topbar"><div className="breadcrumb">Our home <span>/</span> <b>{menu.find(m => m[0] === page)?.[1]}</b></div><div className="topbar-right"><span className="date-label">{new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}</span><div className="profile-avatar">{user.displayName[0]}</div></div></header>
      <div className="page-wrap">
        {page === "meal-plan" && <MealPlan data={data} extraWeeks={preferences.mealPlanExtraWeeks||0} onWeeksChange={weeks=>savePreferences({...preferences,mealPlanExtraWeeks:weeks})} onEdit={recipe=>{setEditingPlannedRecipe(recipe);setModal("edit-planned-meal");}} onOpen={recipe=>{setActiveRecipe(recipe);setModal("recipe-details");}} onRecipes={()=>setPage("recipes")} />}
        {page === "shopping" && <Shopping data={data} trips={data.trips} stores={data.stores} toggleBought={toggleShopping} updateItem={updateItem} onEditItem={editShoppingItem} updateFolder={updateFolder} moveFolder={moveFolder} removeItem={removeShoppingItem} onAdd={openAddItem} onPlanTrip={() => openTripPlanner()} unassignedCount={unassignedTripItems.length} />}
        {page === "recipes" && <Recipes data={data} onOpen={recipe => { setActiveRecipe(recipe); setModal("recipe-details"); }} onEdit={recipe => { setActiveRecipe(recipe); setModal("edit-recipe"); }} onCreate={() => setModal("new-recipe")} />}
        {page === "ingredients" && <Ingredients items={filteredIngredients} allItems={data.ingredients} stores={data.stores} search={search} setSearch={setSearch} onStaple={changeStaple} onHistory={setHistoryIngredient} onAdd={() => openIngredientForm(null, "")} onAddSearch={() => openIngredientForm(null, search.trim())} onEdit={ingredient => openIngredientForm(ingredient)} />}
        {page === "trips" && <Trips data={data} stores={data.stores} onCreate={() => openTripPlanner()} onAddItems={openTripPlanner} onRemoveItem={removeTripItem} onToggle={toggleTripItem} onUpdateItem={updateItem} onComplete={completeTrip} onRestore={restoreMissedItems} />}
        {page === "stores" && <Stores data={data} onAdd={() => setModal("new-store")} onEditStore={editStore} onAddRack={addRack} onUpdateStore={updateStore} onAvailability={setStoreAvailability} onPlaceIngredient={setStoreIngredientPosition} onRenameRack={renameRack} onRemoveRack={removeRack} />}
        {page === "history" && <History events={data.events} />}
      </div>
    </main>
    {toast && <div className="toast">✓ <span>{toast}</span></div>}
    {modal === "recipe" && activeRecipe && <Modal title="Add to meal plan" close={() => setModal("")}><RecipeModal key={activeRecipe.id} recipe={activeRecipe} data={data} scale={scale} setScale={setScale} days={days} setDays={setDays} buyAmounts={buyAmounts} setBuyAmounts={setBuyAmounts} selection={recipeSelection} setSelection={setRecipeSelection} onAdd={addRecipeToList} /></Modal>}
    {modal === "edit-planned-meal" && editingPlannedRecipe && <Modal title="Edit planned meal" close={() => { setModal(""); setEditingPlannedRecipe(null); }}><MealPlanEditModal key={editingPlannedRecipe.id} recipe={editingPlannedRecipe} plans={data.plans.filter(plan=>plan.recipeId===editingPlannedRecipe.id)} onSave={values=>updatePlannedMeal(editingPlannedRecipe.id,values)} /></Modal>}
    {modal === "recipe-details" && activeRecipe && <Modal title="From your recipe book" close={() => setModal("")}><div className="recipe-details">{activeRecipe.photo && <img className="recipe-details-photo" src={activeRecipe.photo} alt={activeRecipe.name} />}<p className="eyebrow">{activeRecipe.servings} servings</p><h2>{activeRecipe.name}</h2><p>{activeRecipe.description}</p>{activeRecipe.sourceUrl&&<a href={activeRecipe.sourceUrl} target="_blank" rel="noreferrer">Oryginalny przepis ↗</a>}<h3>Ingredients</h3>{activeRecipe.ingredients.map((row,index) => { const ingredient = data.ingredients.find(i => i.id === row.ingredientId); return <div key={`${row.ingredientId}-${index}`}><span>{ingredient?.name}</span><small>{row.unit ? formatAmount(row.amount, row.unit) : "Amount not specified"}{row.notes?` · ${row.notes}`:""}</small></div>; })}<div className="recipe-detail-actions"><button className="btn-outline" onClick={() => setModal("edit-recipe")}>Edit recipe</button><button className="btn-primary" onClick={() => openRecipe(activeRecipe)}>Plan this meal <span>→</span></button></div></div></Modal>}
    {modal === "new-recipe" && <Modal title="Add a recipe" close={() => setModal("")}><RecipeCreateModal ingredients={data.ingredients} onCreateIngredient={addIngredientDefinition} onSave={addRecipe} /></Modal>}
    {modal === "edit-recipe" && activeRecipe && <Modal title="Edit recipe" close={() => setModal("recipe-details")}><RecipeCreateModal key={activeRecipe.id} initial={activeRecipe} ingredients={data.ingredients} onCreateIngredient={addIngredientDefinition} onSave={recipe => updateRecipe(activeRecipe.id, recipe)} /></Modal>}
    {modal === "new-store" && <Modal title="Create a store map" close={() => setModal("")}><StoreCreateModal onSave={addStore} /></Modal>}
    {modal === "ingredient" && <Modal title={editingIngredient ? "Edit ingredient" : "Add an ingredient"} close={() => { setModal(ingredientReturnModal || ""); setEditingIngredient(null); setIngredientSeedName(""); setIngredientReturnModal(""); }}><IngredientForm key={editingIngredient?.id || ingredientSeedName} ingredient={editingIngredient} initialName={ingredientSeedName} ingredients={data.ingredients} onSave={saveIngredient} /></Modal>}
    {modal === "add-item" && <Modal title="Add to shopping list" close={() => setModal("")}><div className="form-stack"><label>Ingredient<IngredientPicker autoFocus ingredients={data.ingredients} selectedId={draftIngredientId} onSelect={ingredient=>{setDraftIngredientId(ingredient?.id||"");setDraftUnit(ingredient?.defaultUnit||"");if(!ingredient?.defaultUnit)setDraftAmount("");}} onCreate={name=>{openIngredientForm(null,name,"add-item");return null;}} placeholder="Search ingredients" /></label><div className="amount-form"><label>Unit<select value={draftUnit} onChange={e => {setDraftUnit(e.target.value);if(!e.target.value)setDraftAmount("");}}>{unitOptions.map(unit => <option key={unit} value={unit}>{unit || "—"}</option>)}</select></label>{draftUnit&&<label>Amount<input type="number" min="0" value={draftAmount} onChange={e => setDraftAmount(e.target.value)} placeholder="Optional" /></label>}</div><label>Note or brand<input value={draftNotes} onChange={e=>setDraftNotes(e.target.value)} placeholder="Optional" /></label><label>Folder<FolderPicker folders={data.folders} selectedId={draftFolderId} onSelect={folder=>setDraftFolderId(folder?.id||"")} onCreate={name=>{const folder=createFolder(name);if(folder)setDraftFolderId(folder.id);return folder;}} /></label><button className="btn-primary" onClick={addManualItem} disabled={!draftIngredientId||!draftFolderId}>Add item</button></div></Modal>}
    {modal === "trip" && <Modal title={tripTargetId ? "Add items to trip" : "Plan a shopping trip"} close={() => { setModal(""); setTripTargetId(""); setTripSelection([]); }}><div className="form-stack"><p className="hint">Choose items that aren’t in another active trip. Adding or removing an item from a trip does not change its picked-up status.</p>{tripTargetId ? <p className="trip-planner-target">Adding items to <b>{data.trips.find(trip => trip.id === tripTargetId)?.name}</b></p> : <><label>Trip name<input value={tripName} onChange={e => setTripName(e.target.value)} /></label><label>Store<select value={tripStore || data.stores[0]?.id || ""} onChange={e => setTripStore(e.target.value)}>{data.stores.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label></>}<div className="trip-item-picker"><div className="mapped-title"><h3>Available items</h3><small>{unassignedTripItems.length} unassigned</small></div>{unassignedTripItems.length ? unassignedTripItems.map(item=><label className="trip-pick-row" key={item.id}><input type="checkbox" checked={tripSelection.includes(item.id)} onChange={e=>setTripSelection(current=>e.target.checked?[...current,item.id]:current.filter(id=>id!==item.id))}/><span>{item.name}</span><small>{formatAmount(item.amount,item.unit)}</small></label>) : <p className="hint">Every list item is already in an active trip.</p>}</div><button className="btn-primary" disabled={!tripSelection.length} onClick={createTrip}>{tripTargetId ? "Add selected items" : "Create trip with selected items"} <span>→</span></button></div></Modal>}
    {historyIngredient && <Modal title={`${historyIngredient.name} history`} close={() => setHistoryIngredient(null)}><div className="ingredient-history">{data.events.filter(e => e.ingredientId === historyIngredient.id || (!e.ingredientId && e.detail?.includes(historyIngredient.name))).map(e => <div key={e.id}><b>{e.name}</b><p>{e.detail}</p><small>{new Date(e.at).toLocaleString(undefined, { dateStyle:"medium", timeStyle:"short" })}</small></div>)}{!data.events.some(e => e.ingredientId === historyIngredient.id || (!e.ingredientId && e.detail?.includes(historyIngredient.name))) && <p className="hint">No history for this ingredient yet.</p>}</div></Modal>}
  </div>;
}

function Login({ onSignIn, onSignUp }) {
  const [name, setName] = useState(""); const [password, setPassword] = useState(""); const [displayName, setDisplayName] = useState(""); const [busy, setBusy] = useState(false); const [creating, setCreating] = useState(false); const [message, setMessage] = useState("");
  async function submitLogin(username = name) {
    setBusy(true);
    const result = creating ? await onSignUp(username, password, displayName) : await onSignIn(username, password);
    if (creating && result?.pendingLogin) {
      setCreating(false);
      setPassword("");
      setMessage("Account created and credentials accepted. Sign-in is waiting for this username to be added to ALLOW_LOGIN; try again after the service restarts.");
    } else if (creating && result?.error) {
      setMessage(result.error);
    } else if (result === "login_not_allowed") {
      setMessage("Your credentials are valid, but this username is not on ALLOW_LOGIN yet. Ask the administrator to add it, then try again after the service restarts.");
    } else if (!result) {
      setMessage(creating ? "Could not create the account. Check the username and try again." : "Check your username and password, then try again.");
    }
    setBusy(false);
  }
  return <div className="login-screen"><div className="login-card"><div className="brand login-brand"><span className="brand-icon">t</span><span>terrarium<small>HOME, IN ORDER</small></span></div><p className="eyebrow">A LITTLE MORE IN SYNC</p><h1>Make room for<br/><em>the good stuff.</em></h1><p className="login-copy">Meals, lists, and the small things that make a home feel like yours.</p><form onSubmit={async e => { e.preventDefault(); await submitLogin(); }}>
    {creating && <label>Your name<input value={displayName} onChange={e => setDisplayName(e.target.value)} autoComplete="name" /></label>}<label>Username<input value={name} onChange={e => setName(e.target.value)} autoComplete="username" /></label><label>Password<input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete={creating ? "new-password" : "current-password"} minLength={creating ? 8 : undefined} aria-describedby={creating ? "signup-password-hint" : undefined} /></label>{creating && <small id="signup-password-hint" className="password-hint">Use at least 8 characters.</small>}<button className="btn-primary" disabled={busy}>{creating ? "Create account" : "Come on in"} <span>→</span></button></form>{message && <p className="login-error">{message}</p>}<button className="text-button signup-switch" onClick={() => { setCreating(!creating); setMessage(""); }}>{creating ? "Back to sign in" : "Have an invite? Create an account"}</button></div><div className="login-art"><span className="sun-orb"/><div className="art-caption">A shared place for<br/>all the little plans.</div><div className="plant">✳</div></div></div>;
}

function PageTitle({ eyebrow, title, detail, action }) { return <div className="page-title"><div><p className="eyebrow">{eyebrow}</p><h1>{title}</h1>{detail && <p className="subtitle">{detail}</p>}</div>{action}</div>; }
function Home({ data, activeTrip, onNavigate, onRecipe, onAdd }) {
  const unchecked = data.shoppingItems.filter(i => !i.checked).length;
  const plan = data.plans.slice(0, 3);
  return <>
    <PageTitle eyebrow="SUNDAY, AT HOME" title={<>A little order,<br/><em>a lot more living.</em></>} detail="Your home, your people, and everything you have in mind." />
    <div className="home-grid">
      <section className="panel today-panel"><div className="panel-head"><div><p className="eyebrow">THE WEEK AHEAD</p><h2>On the table</h2></div><button className="text-button" onClick={() => onNavigate("recipes")}>Meal plan <span>↗</span></button></div>
        {plan.length ? plan.map((p, i) => { const recipe = data.recipes.find(r => r.id === p.recipeId); const date=planDateParts(p.day); return <div className="meal-row" key={i}><span className="meal-day"><b>{date.weekday}</b>{date.date&&<small>{date.date}</small>}</span><div className={`meal-illustration tone-${i%3}`}>{i === 0 ? "◉" : i === 1 ? "◒" : "✿"}</div><div className="meal-info"><b>{recipe?.name || "Meal to be planned"}</b><small>{p.servings} servings · Dinner</small></div><span className="row-arrow">↗</span></div>; }) : <Empty text="Add recipes to start planning the week." />}
        <button className="panel-link" onClick={() => onNavigate("recipes")}>Browse recipes <span>→</span></button>
      </section>
      <section className="panel list-panel"><div className="panel-head"><div><p className="eyebrow">OUT AND ABOUT</p><h2>Shopping list</h2></div><button className="round-plus" onClick={() => onNavigate("shopping")}>＋</button></div><div className="list-summary"><div className="ring"><span>{unchecked}</span></div><div><b>{unchecked ? `${unchecked} things to pick up` : "You’re all caught up"}</b><small>{data.shoppingItems.length} items across {data.folders.length} folders</small></div></div><div className="mini-list">{data.shoppingItems.slice(0,3).map(item => <div className="mini-item" key={item.id}><span className={`fake-check ${item.checked ? "checked" : ""}`}>{item.checked ? "✓" : ""}</span><span>{item.name}</span><small>{item.amount ? `${item.amount} ${item.unit}` : ""}</small></div>)}</div><button className="panel-link" onClick={() => onNavigate("shopping")}>Open shopping list <span>→</span></button></section>
      <section className="panel trip-strip"><div className="trip-mark">↗</div><div className="trip-copy"><p className="eyebrow">YOUR NEXT ERRAND</p><h2>{activeTrip ? activeTrip.name : "The weekly shop"}</h2><p>{activeTrip ? `${activeTrip.itemIds.length} items · ${data.stores.find(s=>s.id===activeTrip.storeId)?.name || "Store selected"}` : "Gather a few things and make one good trip of it."}</p></div><button className="btn-outline" onClick={() => activeTrip ? onNavigate("trips") : onAdd()}>{activeTrip ? "Open trip" : "Plan a trip"} <span>→</span></button></section>
      <section className="panel recipe-teaser"><div className="teaser-image"><span>THE KITCHEN NOTEBOOK</span><b>Good food,<br/>made simple.</b><i>✿</i></div><div className="teaser-content"><p className="eyebrow">FROM YOUR RECIPES</p><h2>{data.recipes[0]?.name || "A recipe for tonight"}</h2><p>{data.recipes[0]?.description}</p><button className="text-button" onClick={() => data.recipes[0] && onRecipe(data.recipes[0])}>Add ingredients <span>→</span></button></div></section>
    </div>
  </>;
}

function Shopping({ data, trips, toggleBought, updateItem, onEditItem, updateFolder, moveFolder, removeItem, onAdd, onPlanTrip, unassignedCount }) {
  const [pickedFilter,setPickedFilter]=useState("all");
  const [tripFilter,setTripFilter]=useState("all");
  const [editingId,setEditingId]=useState("");
  const [draft,setDraft]=useState(null);
  const folders=data.folders;
  const openTrips=trips.filter(trip=>!trip.completedAt);
  const activeTripItemIds=new Set(openTrips.flatMap(trip=>trip.itemIds||[]));
  const filteredItems=data.shoppingItems.filter(item=>{
    const picked=pickedFilter==="all"||(pickedFilter==="picked"&&item.checked)||(pickedFilter==="not-picked"&&!item.checked);
    const assigned=activeTripItemIds.has(item.id);
    const trip=tripFilter==="all"||(tripFilter==="assigned"&&assigned)||(tripFilter==="unassigned"&&!assigned);
    return picked&&trip;
  });
  function sortedFolderItems(folderId){
    return filteredItems.filter(item=>item.folderId===folderId).sort((a,b)=>{
      const group=item=>(item.checked?2:0)+(activeTripItemIds.has(item.id)?1:0);
      return group(a)-group(b)||data.shoppingItems.indexOf(a)-data.shoppingItems.indexOf(b);
    });
  }
  function beginEdit(item,trip){setEditingId(item.id);setDraft({folderId:item.folderId||folders[0]?.id||"",tripId:trip?.id||"",notes:item.notes||""});}
  function saveEdit(item){if(!draft)return;onEditItem(item.id,draft);setEditingId("");setDraft(null);}
  return <><PageTitle eyebrow="THE RUNNING LIST" title="Shopping list" detail="Everything your household needs, gathered in one place." action={<button className="btn-primary" onClick={onAdd}>＋ Add item</button>} />
    <div className="shopping-list-filters"><label>Picked up<select value={pickedFilter} onChange={event=>setPickedFilter(event.target.value)}><option value="all">Show all (picked up)</option><option value="picked">Show picked up</option><option value="not-picked">Show not picked up</option></select></label><label>Shopping trip<select value={tripFilter} onChange={event=>setTripFilter(event.target.value)}><option value="all">Show all (assigned or not)</option><option value="assigned">Show only assigned to a trip</option><option value="unassigned">Show unassigned to any trip</option></select></label></div>
    <div className="shopping-layout"><div className="folder-column">{folders.map((folder, ix) => { const items=sortedFolderItems(folder.id); const total=data.shoppingItems.filter(item=>item.folderId===folder.id).length; const activeFilters=pickedFilter!=="all"||tripFilter!=="all"; return <section className="panel folder-panel" key={folder.id}><div className="folder-head"><span className={`folder-dot dot-${ix%4}`}>▤</span><div><h3>{folder.name}</h3><small>{activeFilters?`${items.length} of ${total} items`: `${total} ${total===1?"item":"items"}`}</small></div><div className="folder-order"><button disabled={ix===0} onClick={()=>moveFolder(folder.id,-1)} aria-label={`Move ${folder.name} up`} title="Move up">↑</button><button disabled={ix===folders.length-1} onClick={()=>moveFolder(folder.id,1)} aria-label={`Move ${folder.name} down`} title="Move down">↓</button></div><label className="folder-auto-clean"><input type="checkbox" checked={folder.autoClean!==false} onChange={event=>updateFolder(folder.id,{autoClean:event.target.checked})}/><span>Auto-clean</span></label></div><div className="shopping-rows"><div className="shopping-column-head"><span>ITEM</span><span>AMOUNT</span><span>SHOPPING TRIP</span><span>PICKED UP</span><span>EDIT</span><span/></div>{items.map(item=>{const trip=openTrips.find(candidate=>candidate.itemIds.includes(item.id));return <React.Fragment key={item.id}><div className={`shopping-row ${item.checked?"row-checked":""}`}><div className="shop-item-name"><span>{item.name}</span><small className="shopping-item-source">{item.staple?"PANTRY STAPLE":item.source==="recipe"?"RECIPE":""}</small><ShoppingItemNote item={item} onSave={notes=>updateItem(item.id,{notes})}/></div><div className="amount-edit">{item.unit&&<input aria-label={`${item.name} amount`} type="number" min="0" value={item.amount??""} placeholder="Amount" onChange={event=>updateItem(item.id,{amount:event.target.value===""?null:Number(event.target.value)})}/>}<select aria-label={`${item.name} unit`} value={item.unit||""} onChange={event=>updateItem(item.id,{unit:event.target.value,amount:event.target.value?item.amount:null})}>{unitOptions.map(unit=><option key={unit} value={unit}>{unit||"—"}</option>)}</select></div><span className={`shopping-trip-name ${trip?"has-trip":""}`}>{trip?.name||""}</span><button className={`check shopping-bought ${item.checked?"on":""}`} onClick={()=>toggleBought(item.id)} aria-label={`${item.checked?"Unmark":"Mark"} ${item.name} as picked up`} title={item.checked?"Picked up":"Not picked up"}>{item.checked?"✓":""}</button><button className="text-button shopping-edit-button" onClick={()=>{if(editingId===item.id){setEditingId("");setDraft(null);}else beginEdit(item,trip);}}>{editingId===item.id?"Close":"Edit"}</button><button className="remove-item" onClick={()=>removeItem(item.id)} aria-label={`Remove ${item.name}`}>×</button></div>{editingId===item.id&&draft&&<div className="shopping-row-editor"><label>Folder<select value={draft.folderId} onChange={event=>setDraft({...draft,folderId:event.target.value})}>{folders.map(entry=><option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label><label>Shopping trip<select value={draft.tripId} onChange={event=>setDraft({...draft,tripId:event.target.value})}><option value="">No trip</option>{openTrips.map(entry=><option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label><button className="btn-primary" onClick={()=>saveEdit(item)}>Save</button><button className="text-button" onClick={()=>{setEditingId("");setDraft(null);}}>Cancel</button></div>}</React.Fragment>;})}{!items.length&&<p className="empty-folder-note">{total?"No items match these filters.":"No items in this folder."}</p>}</div></section>;})}<button className="add-folder" onClick={onAdd}>＋ &nbsp; Add another item</button>
    </div><aside className="trip-builder panel"><p className="eyebrow">SHOPPING TRIPS</p><h2>Plan a trip</h2><p>Choose items that aren’t already assigned to another active trip.</p><div className="builder-stat"><span>{unassignedCount}</span><small>items available<br/>to add</small></div><button className="btn-primary full" onClick={onPlanTrip} disabled={!unassignedCount}>Plan a trip <span>→</span></button></aside></div>
  </>;
}
function ShoppingMapView({ data, store, items, toggleBought }) {
  const [highlightedId,setHighlightedId]=useState("");
  const markerRefs=useRef({});
  const location=item=>ingredientStorePosition(data.ingredients,item.ingredientId,store.id);
  const located=items.filter(item=>Number.isFinite(location(item)?.x)&&Number.isFinite(location(item)?.y));
  const ordered=routeOrder(located,store,location);
  const unplaced=items.filter(item=>!located.includes(item));
  const numbered=[...ordered,...unplaced];
  const numberById=new Map(numbered.map((item,index)=>[item.id,index+1]));
  const rackRects=store.aisleRects?.length?store.aisleRects:(store.aisles||[]).map((name,index)=>({name,x:8+(index%3)*30,y:12+Math.floor(index/3)*32,w:23,h:16}));
  const entry=store.entrance||{x:50,y:100};const exit=store.exit||{x:85,y:0};
  const pathPoints=ordered.length?routeAroundRacks([entry,...ordered.map(location),exit],rackRects,store.ratio||1.55).map(point=>`${point.x},${point.y}`).join(" "):"";
  function findOnMap(item) { setHighlightedId(item.id); markerRefs.current[item.id]?.scrollIntoView({behavior:"smooth",block:"center",inline:"center"}); window.setTimeout(()=>setHighlightedId(current=>current===item.id?"":current),2200); }
  return <div className="shopping-map-view"><div className="shopping-map-viewport"><div className="shopping-route-map" style={{aspectRatio:store.ratio||1.55}}>
    {rackRects.map((rack,index)=><div key={`${rack.name}-${index}`} className="shopping-map-rack" title={rack.name} style={{left:`${rack.x}%`,top:`${rack.y}%`,width:`${rack.w}%`,height:`${rack.h}%`}}>{rack.name}</div>)}
    {(store.captions||[]).map(caption=><span key={caption.id} className="shopping-map-caption" style={{left:`${caption.x}%`,top:`${caption.y}%`,transform:`translate(-50%,-50%) rotate(${caption.rotation||0}deg)`}}>{caption.text}</span>)}
    {pathPoints&&<svg className="shopping-route-path" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polyline points={pathPoints}/></svg>}
    {ordered.map(item=>{const point=location(item);return <button key={item.id} ref={element=>markerRefs.current[item.id]=element} className={`shopping-map-marker ${highlightedId===item.id?"highlighted":""}`} style={{left:`${point.x}%`,top:`${point.y}%`}} onClick={()=>findOnMap(item)} aria-label={`${numberById.get(item.id)} ${item.name}`}>{numberById.get(item.id)}</button>;})}
    <span className="shopping-map-endpoint" style={mapEndpointStyle(entry)}>IN</span><span className="shopping-map-endpoint exit" style={mapEndpointStyle(exit)}>OUT</span>
  </div></div><aside className="shopping-map-list"><div className="shopping-map-list-head"><b>List order</b><small>{items.length} items · {unplaced.length} unplaced</small></div><div className="shopping-map-list-scroll">{numbered.map(item=>{const number=numberById.get(item.id);const mapped=located.includes(item);return <div className={`shopping-map-list-row ${highlightedId===item.id?"highlighted":""}`} key={item.id}><span className="shopping-map-number">{number}</span><div className="shopping-map-item-copy"><b>{item.name}</b><small>{item.notes|| (mapped?`Mapped via ${location(item).sourceIngredient.name}`:"Not placed anywhere")}</small></div><button className={`check shopping-map-check ${item.checked?"on":""}`} onClick={()=>toggleBought(item.id)} aria-label={`${item.checked?"Unmark":"Mark"} ${item.name} as picked up`}>{item.checked?"✓":""}</button><button className="text-button find-map-button" disabled={!mapped} onClick={()=>findOnMap(item)}>{mapped?"Find on map":"Unplaced"}</button></div>;})}</div></aside></div>;
}

function ShoppingItemNote({item,onSave}) {
  const [draft,setDraft]=useState(item.notes||"");
  useEffect(()=>setDraft(item.notes||""),[item.notes]);
  function save(){const notes=draft.trim();if(notes!==(item.notes||""))onSave(notes);}
  return <input className={`shopping-item-note ${item.notes?"has-note":"empty-note"}`} value={draft} onChange={event=>setDraft(event.target.value)} onBlur={save} onKeyDown={event=>{if(event.key==="Enter")event.currentTarget.blur();if(event.key==="Escape"){setDraft(item.notes||"");event.currentTarget.blur();}}} aria-label={`Note for ${item.name}`} placeholder="Specify note" />;
}

function Recipes({ data, onOpen, onEdit, onCreate }) { return <><PageTitle eyebrow="COOK SOMETHING LOVELY" title="Recipe book" detail="Good things to make, ready to become a meal plan." action={<button className="btn-primary" onClick={onCreate}>＋ Add recipe</button>} />{data.recipes.length ? <div className="recipe-grid">{data.recipes.map(r => <article className="recipe-card" key={r.id}><div className={`recipe-cover ${r.photo ? "has-photo" : ""}`}>{r.photo && <img src={r.photo} alt={r.name} />}</div><div className="recipe-card-body"><p className="eyebrow">{r.servings} SERVINGS</p><h2>{r.name}</h2><p>{r.description}</p>{r.sourceUrl&&<a href={r.sourceUrl} target="_blank" rel="noreferrer">Oryginalny przepis ↗</a>}<div className="recipe-card-actions"><button className="text-button" onClick={() => onOpen(r)}>View recipe <span>→</span></button><button className="text-button" onClick={() => onEdit(r)}>Edit recipe</button></div></div></article>)}</div> : <Empty text="Your recipe book is empty. Add a recipe to get started." />}</>; }

function Ingredients({ items, allItems, stores, search, setSearch, onStaple, onHistory, onAdd, onAddSearch, onEdit }) {
  const [sortMode, setSortMode] = useState("recent");
  const insertionOrder = new Map(allItems.map((item, index) => [item.id, index]));
  const compare = (a, b) => sortMode === "recent" ? insertionOrder.get(b.id) - insertionOrder.get(a.id) : a.name.localeCompare(b.name);
  const visible = new Set(items.map(item=>item.id));
  if (search.trim()) for (const item of items) { let parent=allItems.find(entry=>entry.id===item.parentId); while(parent){visible.add(parent.id);parent=allItems.find(entry=>entry.id===parent.parentId);} }
  const childrenOf = parentId => allItems.filter(item=>item.parentId===parentId&&visible.has(item.id)).sort(compare);
  const roots=allItems.filter(item=>!item.parentId&&visible.has(item.id)).sort(compare);
  const renderItem=(i,depth=0)=><React.Fragment key={i.id}><div className="ingredient-row" style={{paddingLeft:`${depth*22}px`}}><div className="ingredient-label"><span className="ingredient-symbol">◇</span><div><b>{i.name}</b><small>{i.defaultUnit ? `Usually measured in ${i.defaultUnit}` : "No default amount"}{i.parentId?` · under ${allItems.find(parent=>parent.id===i.parentId)?.name||"ingredient"}`:""}</small></div><div className="ingredient-actions"><button className="text-button" onClick={() => onEdit(i)}>Edit</button><button className="text-button" onClick={() => onHistory(i)}>History</button></div></div><div className="store-tags">{stores.filter(store => i.storeLocations?.[store.id]).map(store => <span key={store.id}>{store.name}{Number.isFinite(i.storeLocations[store.id].x) ? " · mapped" : ""}</span>)}{!stores.some(store => i.storeLocations?.[store.id]) && <small>Not mapped yet</small>}</div><button className={`toggle ${i.staple ? "enabled" : ""}`} onClick={() => onStaple(i)} aria-label={`Toggle ${i.name} staple`}><span/></button></div>{childrenOf(i.id).map(child=>renderItem(child,depth+1))}</React.Fragment>;
  return <><PageTitle eyebrow="WHAT YOU COOK WITH" title="Ingredients" detail="Your shared ingredient tree, including specific varieties." action={<button className="btn-primary" onClick={onAdd}>＋ Add ingredient</button>} /><section className="panel ingredients-panel"><div className="ingredient-toolbar"><div><h2>Ingredient collection</h2><p>Choose staples and set each item’s place in a store.</p></div><input type="search" className="search-box" aria-label="Search ingredients" placeholder="⌕  Find an ingredient" value={search} onChange={e => setSearch(e.target.value)} /></div>{!items.length ? <div className="ingredient-empty">{search.trim() ? <><p>No ingredients found for <b>“{search.trim()}”</b>.</p><button className="btn-outline" onClick={onAddSearch}>＋ Add “{search.trim()}”</button></> : <><p>Your ingredient collection is empty.</p><button className="btn-outline" onClick={onAdd}>＋ Add your first ingredient</button></>}</div> : <><div className="ingredient-list-controls"><span>Sort by</span><button className={sortMode==="recent"?"selected":""} onClick={()=>setSortMode("recent")}>Recently added</button><button className={sortMode==="name"?"selected":""} onClick={()=>setSortMode("name")}>Name</button></div><div className="table-head"><span>INGREDIENT</span><span>AVAILABLE AT</span><span>STAPLE</span></div>{roots.map(root=>renderItem(root))}</>}</section></>;
}

function IngredientForm({ ingredient, initialName, ingredients, onSave }) {
  const [name, setName] = useState(ingredient?.name || initialName || "");
  const [unit, setUnit] = useState(ingredient?.defaultUnit || "");
  const [parentId,setParentId]=useState(ingredient?.parentId||"");
  const parents=ingredients.filter(item=>item.id!==ingredient?.id);
  return <form className="form-stack" onSubmit={e => { e.preventDefault(); onSave({ name, defaultUnit:unit, parentId }); }}><label>Exact ingredient name<input autoFocus required value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Cytryny" /></label><label>Parent ingredient<ParentIngredientPicker ingredients={parents} selectedId={parentId} onSelect={setParentId}/></label><label>Usual unit<select value={unit} onChange={e => setUnit(e.target.value)}>{unitOptions.map(option => <option key={option || "none"} value={option}>{option || "No default amount"}</option>)}</select></label><button className="btn-primary">{ingredient ? "Save changes" : "Add ingredient"}</button></form>;
}

function normalizeIngredientText(value) { return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim(); }
function trigramSet(value) {
  const padded = `  ${value} `;
  const trigrams = new Set();
  for (let i = 0; i < padded.length - 2; i++) trigrams.add(padded.slice(i, i + 3));
  return trigrams;
}
function ingredientSearchScore(name, query) {
  const candidate = normalizeIngredientText(name);
  if (candidate === query) return 1000;
  if (candidate.startsWith(query)) return 850 - Math.min(candidate.length - query.length, 100);
  if (candidate.includes(query)) return 700 - candidate.indexOf(query);
  const queryTokens = query.split(/\s+/).filter(Boolean);
  const candidateTokens = candidate.split(/\s+/);
  if (queryTokens.every(token => candidateTokens.some(word => word.startsWith(token)))) return 650;
  const queryTrigrams = trigramSet(query);
  const candidateTrigrams = trigramSet(candidate);
  let overlap = 0;
  for (const trigram of queryTrigrams) if (candidateTrigrams.has(trigram)) overlap++;
  const dice = (2 * overlap) / (queryTrigrams.size + candidateTrigrams.size);
  return dice >= 0.2 ? 500 * dice : 0;
}

function ParentIngredientPicker({ingredients,selectedId,onSelect}) {
  const selected=ingredients.find(item=>item.id===selectedId);
  const [query,setQuery]=useState(selected?.name||"");const [open,setOpen]=useState(false);
  useEffect(()=>{setQuery(selected?.name||"");},[selectedId,selected?.name]);
  const normalized=normalizeIngredientText(query);
  const matches=useMemo(()=>{
    if(!normalized)return [...ingredients].sort((a,b)=>a.name.localeCompare(b.name)).slice(0,8);
    return ingredients.map(item=>({item,score:ingredientSearchScore(item.name,normalized)})).filter(entry=>entry.score>0).sort((a,b)=>b.score-a.score||a.item.name.localeCompare(b.item.name)).slice(0,8).map(entry=>entry.item);
  },[ingredients,normalized]);
  function choose(item){onSelect(item?.id||"");setQuery(item?.name||"");setOpen(false);}
  return <div className="ingredient-picker parent-ingredient-picker"><input value={query} placeholder="Search parent ingredient" onFocus={()=>setOpen(true)} onChange={event=>{setQuery(event.target.value);if(selectedId)onSelect("");setOpen(true);}} onKeyDown={event=>{if(event.key==="Escape")setOpen(false);if(event.key==="Enter"&&open){event.preventDefault();if(matches.length)choose(matches[0]);}}}/>{open&&<div className="ingredient-picker-options"><button type="button" className="parent-top-level" onMouseDown={event=>event.preventDefault()} onClick={()=>choose(null)}><span>Top level</span><small>No parent ingredient</small></button>{matches.map(item=><button type="button" key={item.id} onMouseDown={event=>event.preventDefault()} onClick={()=>choose(item)}><span>{item.name}</span><small>{item.defaultUnit||"No default amount"}{item.parentId?` · ${ingredients.find(parent=>parent.id===item.parentId)?.name||""}`:""}</small></button>)}{!matches.length&&<p>No matching ingredients.</p>}</div>}</div>;
}

function IngredientPicker({ ingredients, selectedId, onSelect, onCreate, placeholder = "Search ingredients", autoFocus = false }) {
  const selected = ingredients.find(item => item.id === selectedId);
  const [query, setQuery] = useState(selected?.name || "");
  const [open, setOpen] = useState(false);
  useEffect(() => { if (selected) setQuery(selected.name); }, [selectedId, selected?.name]);
  const normalizedQuery = normalizeIngredientText(query);
  const matches = useMemo(() => {
    if (!normalizedQuery) return [...ingredients].sort((a,b)=>a.name.localeCompare(b.name)).slice(0,6);
    return ingredients.map(item=>({item,score:ingredientSearchScore(item.name,normalizedQuery)})).filter(entry=>entry.score>0).sort((a,b)=>b.score-a.score||a.item.name.localeCompare(b.item.name)).slice(0,6).map(entry=>entry.item);
  }, [ingredients, normalizedQuery]);
  const exactMatch = ingredients.some(item=>normalizeIngredientText(item.name)===normalizedQuery);
  function select(item) { onSelect(item); setQuery(item?.name || ""); setOpen(false); }
  function create() { const item=onCreate(query.trim()); if(item)select(item); }
  return <div className="ingredient-picker"><input autoFocus={autoFocus} value={query} placeholder={placeholder} onFocus={()=>setOpen(true)} onChange={event=>{setQuery(event.target.value);if(selectedId)onSelect(null);setOpen(true);}} onKeyDown={event=>{if(event.key==="Escape")setOpen(false);if(event.key==="Enter"&&open){event.preventDefault();if(matches.length)select(matches[0]);else if(query.trim()&&!exactMatch)create();}}}/>{open&&<div className="ingredient-picker-options">{matches.map(item=><button type="button" key={item.id} onMouseDown={event=>event.preventDefault()} onClick={()=>select(item)}><span>{item.name}</span><small>{item.defaultUnit||"No default amount"}{item.staple?" · staple":""}{item.parentId?` · ${ingredients.find(parent=>parent.id===item.parentId)?.name||""}`:""}</small></button>)}{query.trim()&&!exactMatch&&<button type="button" className="ingredient-picker-create" onMouseDown={event=>event.preventDefault()} onClick={create}><span>＋ Add “{query.trim()}” as an ingredient</span><small>New ingredient · no default amount · not a staple</small></button>}{!matches.length&&!query.trim()&&<p>Type to search your ingredients.</p>}</div>}</div>;
}

function FolderPicker({ folders, selectedId, onSelect, onCreate }) {
  const selected=folders.find(folder=>folder.id===selectedId);
  const [query,setQuery]=useState(selected?.name||"");
  const [open,setOpen]=useState(false);
  useEffect(()=>{if(selected)setQuery(selected.name);},[selectedId,selected?.name]);
  const normalized=normalizeIngredientText(query);
  const matches=useMemo(()=>{
    if(!normalized)return [...folders].sort((a,b)=>a.name.localeCompare(b.name)).slice(0,6);
    return folders.map(folder=>({folder,score:ingredientSearchScore(folder.name,normalized)})).filter(entry=>entry.score>0).sort((a,b)=>b.score-a.score||a.folder.name.localeCompare(b.folder.name)).slice(0,6).map(entry=>entry.folder);
  },[folders,normalized]);
  const exact=folders.some(folder=>normalizeIngredientText(folder.name)===normalized);
  function select(folder){onSelect(folder);setQuery(folder?.name||"");setOpen(false);}
  function create(){const folder=onCreate(query.trim());if(folder)select(folder);}
  return <div className="ingredient-picker folder-picker"><input value={query} placeholder="Search folders" onFocus={()=>setOpen(true)} onChange={event=>{setQuery(event.target.value);if(selectedId)onSelect(null);setOpen(true);}} onKeyDown={event=>{if(event.key==="Escape")setOpen(false);if(event.key==="Enter"&&open){event.preventDefault();if(matches.length)select(matches[0]);else if(query.trim()&&!exact)create();}}}/>{open&&<div className="ingredient-picker-options">{matches.map(folder=><button type="button" key={folder.id} onMouseDown={event=>event.preventDefault()} onClick={()=>select(folder)}><span>{folder.name}</span><small>Auto-clean {folder.autoClean===false?"off":"on"}</small></button>)}{query.trim()&&!exact&&<button type="button" className="ingredient-picker-create" onMouseDown={event=>event.preventDefault()} onClick={create}><span>＋ Create “{query.trim()}” folder</span><small>Auto-clean on by default</small></button>}{!matches.length&&!query.trim()&&<p>Type to search folders.</p>}</div>}</div>;
}

function Trips({ data, stores, onCreate, onAddItems, onRemoveItem, onToggle, onUpdateItem, onComplete, onRestore }) {
  const open=data.trips.filter(t=>!t.completedAt); const past=data.trips.filter(t=>t.completedAt);
  return <><PageTitle eyebrow="SHOPPING" title="Shopping trips" detail="Your trip items and picked-up status, shared with the shopping list." action={<button className="btn-primary" onClick={onCreate}>New trip</button>}/>
    {open.length?open.map(trip=><TripCard key={trip.id} trip={trip} data={data} stores={stores} onAddItems={onAddItems} onRemoveItem={onRemoveItem} onToggle={onToggle} onUpdateItem={onUpdateItem} onComplete={onComplete}/>):<div className="empty-state"><h2>No active trips</h2><p>Choose unassigned items from your shopping list to plan a trip.</p><button className="btn-outline" onClick={onCreate}>Plan a trip</button></div>}
    {past.length>0&&<section className="past-trips"><p className="eyebrow">COMPLETED</p>{past.slice(0,4).map(t=><div key={t.id}><span>✓</span><b>{t.name}</b><small>{new Date(t.completedAt).toLocaleDateString()} · {t.completedIds.length} picked up</small>{(t.missedItems||[]).length>0&&!t.restoredAt&&<button className="text-button" onClick={()=>onRestore(t)}>Restore {t.missedItems.length} missed</button>}</div>)}</section>}
  </>;
}

function TripCard({trip,data,stores,onAddItems,onRemoveItem,onToggle,onUpdateItem,onComplete}) {
  const [viewMode,setViewMode]=useState("list");
  const store=stores.find(s=>s.id===trip.storeId);
  const lines=trip.itemIds.map(id=>data.shoppingItems.find(i=>i.id===id)).filter(Boolean);
  const position=item=>ingredientStorePosition(data.ingredients,item.ingredientId,store?.id);
  const located=lines.filter(i=>Number.isFinite(position(i)?.x)&&Number.isFinite(position(i)?.y));
  const unplaced=lines.filter(i=>!located.includes(i));
  const ordered=routeOrder(located,store,position);
  const pickedUp=lines.filter(item=>item.checked).length;
  const line=item=><TripItemRow key={item.id} item={item} tripId={trip.id} position={position(item)} onToggle={onToggle} onRemove={onRemoveItem} onUpdateItem={onUpdateItem}/>;
  return <section className="panel trip-detail"><div className="trip-detail-head"><div><p className="eyebrow">IN PROGRESS · {new Date(trip.createdAt).toLocaleDateString()}</p><h2>{trip.name}</h2><p>{store?.name||"Store not selected"}</p></div><div className="trip-detail-tools"><button className="text-button" onClick={()=>onAddItems(trip)}>＋ Add items</button>{store&&<button className="btn-outline" onClick={()=>setViewMode(viewMode==="list"?"map":"list")}>{viewMode==="list"?"Map view":"List view"}</button>}</div></div>{viewMode==="map"&&store?<ShoppingMapView data={data} store={store} items={lines} toggleBought={id=>onToggle(trip.id,id)}/>:<><p className="route-note">Items follow their mapped positions from the entrance. Unmapped items are listed last.</p><div className="trip-checklist">{ordered.map(line)}{ordered.length&&unplaced.length?<div className="unplaced-label">NOT PLACED <span>{unplaced.length}</span></div>:null}{unplaced.map(line)}{!lines.length&&<p className="hint">No items in this trip yet. Add available items from your shopping list.</p>}</div></>}<div className="trip-footer"><span>{pickedUp} of {trip.itemIds.length} picked up</span><button className="btn-primary" onClick={()=>onComplete(trip)}>Complete trip</button></div></section>;
}

function TripItemRow({item,tripId,position,onToggle,onRemove,onUpdateItem}) {
  const [editing,setEditing]=useState(false);const [notes,setNotes]=useState(item.notes||"");
  useEffect(()=>setNotes(item.notes||""),[item.notes]);
  return <div className="trip-line-wrapper"><div className="trip-line-main"><button className={`trip-line ${item.checked?"done":""}`} onClick={()=>onToggle(tripId,item.id)}><span className={`check ${item.checked?"on":""}`}>{item.checked?"✓":""}</span><span className="trip-line-name">{item.name}<small>{item.notes|| (position?`Mapped via ${position.sourceIngredient.name}`:"Not placed anywhere")}</small></span><span className="trip-line-amount">{formatAmount(item.amount,item.unit)}</span></button><div className="trip-line-actions"><button className="text-button" onClick={()=>setEditing(value=>!value)}>{editing?"Close":"Edit note"}</button><button className="remove-from-trip" onClick={()=>onRemove(tripId,item.id)} aria-label={`Remove ${item.name} from shopping trip`}>Remove</button></div></div>{editing&&<div className="trip-note-editor"><label>Shopping list note<textarea rows="2" value={notes} onChange={event=>setNotes(event.target.value)} placeholder="Brand, alternative, or other detail"/></label><button className="btn-primary" onClick={()=>{onUpdateItem(item.id,{notes:notes.trim()});setEditing(false);}}>Save note</button></div>}</div>;
}

function routeOrder(items, store, getPosition) { const remaining=[...items]; const ordered=[]; let point=store?.entrance||{x:50,y:100}; const ratio=store?.ratio||1; while(remaining.length){let best=0;let bestDistance=Infinity;remaining.forEach((item,index)=>{const p=getPosition(item);const distance=Math.hypot((p.x-point.x)*ratio,p.y-point.y);if(distance<bestDistance){bestDistance=distance;best=index;}});const [next]=remaining.splice(best,1);ordered.push(next);point=getPosition(next);}return ordered; }

function routeAroundRacks(stops,racks,ratio=1) {
  const corners=racks.flatMap(rack=>{const pad=0.8;const left=Math.max(0,rack.x-pad),right=Math.min(100,rack.x+rack.w+pad),top=Math.max(0,rack.y-pad),bottom=Math.min(100,rack.y+rack.h+pad);return [{x:left,y:top},{x:right,y:top},{x:right,y:bottom},{x:left,y:bottom}];});
  const inside=(point,rack)=>point.x>rack.x+0.12&&point.x<rack.x+rack.w-0.12&&point.y>rack.y+0.12&&point.y<rack.y+rack.h-0.12;
  const clear=(a,b)=>{const distance=Math.hypot((b.x-a.x)*ratio,b.y-a.y);const steps=Math.max(2,Math.ceil(distance*2));for(let step=1;step<steps;step++){const t=step/steps;const point={x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t};if(racks.some(rack=>inside(point,rack)))return false;}return true;};
  const distance=(a,b)=>Math.hypot((b.x-a.x)*ratio,b.y-a.y);
  const path=[];
  for(let segment=0;segment<stops.length-1;segment++){
    const start=stops[segment],finish=stops[segment+1],nodes=[start,finish,...corners];
    const costs=nodes.map((_,index)=>index===0?0:Infinity),previous=nodes.map(()=>-1),visited=new Set();
    while(visited.size<nodes.length){let current=-1;for(let i=0;i<nodes.length;i++)if(!visited.has(i)&&(current<0||costs[i]<costs[current]))current=i;if(current<0||!Number.isFinite(costs[current]))break;if(current===1)break;visited.add(current);for(let next=0;next<nodes.length;next++){if(next===current||visited.has(next)||!clear(nodes[current],nodes[next]))continue;const cost=costs[current]+distance(nodes[current],nodes[next]);if(cost<costs[next]){costs[next]=cost;previous[next]=current;}}}
    const segmentPath=[];let cursor=1;if(Number.isFinite(costs[cursor])){while(cursor>=0){segmentPath.unshift(nodes[cursor]);if(cursor===0)break;cursor=previous[cursor];}}else segmentPath.push(start,finish);
    path.push(...(segment===0?segmentPath:segmentPath.slice(1)));
  }
  return path;
}

function Stores({ data, onAdd, onEditStore, onAddRack, onUpdateStore, onAvailability, onPlaceIngredient, onRenameRack, onRemoveRack }) {
  return <><PageTitle eyebrow="STORES" title="Stores" detail="Map racks and ingredient locations." action={<button className="btn-primary" onClick={onAdd}>Add store</button>} />{data.stores.map(store => <section className="panel store-panel" key={store.id}><div className="store-heading"><div className="store-mark">⌖</div><div><h2>{store.name}</h2><p>{store.address || ""}</p></div><button className="text-button" onClick={() => onEditStore(store)}>Edit details</button></div><StoreMapEditor store={store} ingredients={data.ingredients} onAddRack={onAddRack} onUpdateStore={onUpdateStore} onAvailability={onAvailability} onPlaceIngredient={onPlaceIngredient} onRenameRack={onRenameRack} onRemoveRack={onRemoveRack} /></section>)}</>;
}

function initialRackRects(store) {
  if (store.aisleRects?.length) return store.aisleRects;
  return (store.aisles || []).map((name, index) => ({ name, x: 8 + (index % 3) * 30, y: 12 + Math.floor(index / 3) * 32, w: 23, h: 16 }));
}

function pointIsOnRackEdge(point, rack) {
  if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) return false;
  const tolerance = 0.75;
  const right = rack.x + rack.w;
  const bottom = rack.y + rack.h;
  const withinX = point.x >= rack.x - tolerance && point.x <= right + tolerance;
  const withinY = point.y >= rack.y - tolerance && point.y <= bottom + tolerance;
  return (withinX && (Math.abs(point.y - rack.y) <= tolerance || Math.abs(point.y - bottom) <= tolerance)) ||
    (withinY && (Math.abs(point.x - rack.x) <= tolerance || Math.abs(point.x - right) <= tolerance));
}

function StoreMapEditor({ store, ingredients, onAddRack, onUpdateStore, onAvailability, onPlaceIngredient, onRenameRack, onRemoveRack }) {
  const mapRef = useRef(null); const dragRef = useRef(null);
  const [rects, setRects] = useState(() => initialRackRects(store)); const [mode, setMode] = useState("select"); const [selectedIngredient, setSelectedIngredient] = useState(""); const [selectedCaption, setSelectedCaption] = useState(""); const [selectedRackIndex, setSelectedRackIndex] = useState(null); const [rackNameDraft, setRackNameDraft] = useState(""); const [ratio, setRatio] = useState(store.ratio || 1.55); const [showIngredients, setShowIngredients] = useState(true); const [zoom, setZoom] = useState(1);
  useEffect(() => { setRects(initialRackRects(store)); setRatio(store.ratio || 1.55); setZoom(1); setSelectedRackIndex(null); setRackNameDraft(""); }, [store.id, store.aisleRects, store.ratio]);
  function point(event) { const box = mapRef.current.getBoundingClientRect(); return { x: Math.max(0, Math.min(100, (event.clientX - box.left) / box.width * 100)), y: Math.max(0, Math.min(100, (event.clientY - box.top) / box.height * 100)) }; }
  function mapClick(event) {
    const p = point(event);
    if (selectedIngredient) {
      const rackIndex = Number(event.target.closest(".map-rack")?.dataset.rackIndex);
      const rack = Number.isInteger(rackIndex) ? rects[rackIndex] : null;
      if (!rack) return;
      const box = mapRef.current.getBoundingClientRect();
      const px = (p.x - rack.x) / 100 * box.width;
      const py = (p.y - rack.y) / 100 * box.height;
      const right = rack.x + rack.w; const bottom = rack.y + rack.h;
      const edges = [
        { distance: Math.abs(py), point: { x: Math.max(rack.x, Math.min(right, p.x)), y: rack.y } },
        { distance: Math.abs((right - p.x) / 100 * box.width), point: { x: right, y: Math.max(rack.y, Math.min(bottom, p.y)) } },
        { distance: Math.abs((bottom - p.y) / 100 * box.height), point: { x: Math.max(rack.x, Math.min(right, p.x)), y: bottom } },
        { distance: Math.abs(px), point: { x: rack.x, y: Math.max(rack.y, Math.min(bottom, p.y)) } },
      ].sort((a, b) => a.distance - b.distance);
      onPlaceIngredient(selectedIngredient, store.id, edges[0].point); setSelectedIngredient(""); setMode("select"); return;
    }
    if (event.target.closest(".map-object") && mode !== "caption" && mode !== "move-caption") return;
    if (mode === "move-caption" && selectedCaption) { onUpdateStore(store.id, { captions: store.captions.map(c=>c.id===selectedCaption?{...c,x:p.x,y:p.y}:c) }); setMode("select"); return; }
    if (mode === "entrance" || mode === "exit") { const candidates = [{ d:p.y, edge:"top", x:p.x, y:0 }, { d:100-p.y, edge:"bottom", x:p.x, y:100 }, { d:p.x, edge:"left", x:0, y:p.y }, { d:100-p.x, edge:"right", x:100, y:p.y }].sort((a,b)=>a.d-b.d); const {x,y,edge}=candidates[0]; onUpdateStore(store.id, { [mode]: {x,y,edge} }); setMode("select"); return; }
    if (mode === "caption") { const text = window.prompt("Caption text"); if (!text?.trim()) return; onUpdateStore(store.id, { captions: [...(store.captions || []), { id: uid(), text: text.trim(), x:p.x, y:p.y, rotation:0 }] }); setMode("select"); }
  }
  function beginDrag(event, index, action) { event.stopPropagation(); if (selectedIngredient) return; setSelectedRackIndex(index); setRackNameDraft(rects[index].name); event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); dragRef.current = { index, action, start: point(event), initial: rects[index], latest: rects }; }
  function moveDrag(event) { if (!dragRef.current) return; const drag = dragRef.current; const p = point(event); const dx = p.x - drag.start.x; const dy = p.y - drag.start.y; const item = { ...drag.initial }; const min = 0.35;
    if (drag.action === "move") { item.x = Math.max(0, Math.min(100-item.w, drag.initial.x + dx)); item.y = Math.max(0, Math.min(100-item.h, drag.initial.y + dy)); }
    if (drag.action === "e") item.w = Math.max(min, Math.min(100-item.x, drag.initial.w + dx));
    if (drag.action === "s") item.h = Math.max(min, Math.min(100-item.y, drag.initial.h + dy));
    if (drag.action === "w") { const width=Math.max(min,drag.initial.w-dx); item.x=Math.min(drag.initial.x+drag.initial.w-min,Math.max(0,drag.initial.x+dx)); item.w=width; }
    if (drag.action === "n") { const height=Math.max(min,drag.initial.h-dy); item.y=Math.min(drag.initial.y+drag.initial.h-min,Math.max(0,drag.initial.y+dy)); item.h=height; }
    const updated = rects.map((r,i)=>i===drag.index?item:r); drag.latest = updated; setRects(updated);
  }
  function endDrag() { if (!dragRef.current) return; onUpdateStore(store.id, { aisleRects: dragRef.current.latest }); dragRef.current = null; }
  const located = ingredients.filter(i => i.storeLocations?.[store.id] && Number.isFinite(i.storeLocations[store.id].x) && Number.isFinite(i.storeLocations[store.id].y));
  const selectedRack = selectedRackIndex === null ? null : rects[selectedRackIndex];
  const attachedIngredientCount = selectedRack ? ingredients.filter(item => pointIsOnRackEdge(item.storeLocations?.[store.id], selectedRack)).length : 0;
  const entry = store.entrance || {x:50,y:100}; const exit = store.exit || {x:85,y:0};
  return <>
    <div className="map-editor-toolbar"><div><p className="eyebrow">STORE FLOOR MAP</p><small>Drag racks to move and pull their edges to resize. Choose an ingredient, then click its rack to place it along the nearest edge.</small></div><div className="map-controls"><label>WIDTH / HEIGHT <input type="range" min="0.25" max="4" step="0.05" value={ratio} onChange={e=>setRatio(Number(e.target.value))} onPointerUp={e=>onUpdateStore(store.id,{ratio:Number(e.currentTarget.value)})} /><b>{ratio.toFixed(2)} : 1</b></label><div className="map-zoom"><span>ZOOM</span><button onClick={()=>setZoom(Math.max(0.5,Math.round((zoom-0.25)*100)/100))} aria-label="Zoom out">−</button><b>{Math.round(zoom*100)}%</b><button onClick={()=>setZoom(Math.min(3,Math.round((zoom+0.25)*100)/100))} aria-label="Zoom in">＋</button><button className="zoom-reset" onClick={()=>setZoom(1)}>Reset</button></div></div></div>
    <div className={`store-editor-layout ${showIngredients?"":"no-map-inventory"}`}><div className="map-workspace"><div className="map-tools"><button className={mode==="entrance"?"tool-active":""} onClick={()=>{setSelectedIngredient("");setMode("entrance");}}>＋ Entrance</button><button className={mode==="exit"?"tool-active":""} onClick={()=>{setSelectedIngredient("");setMode("exit");}}>＋ Exit</button><button className={mode==="caption"?"tool-active":""} onClick={()=>{setSelectedIngredient("");setMode("caption");}}>＋ Caption</button><button onClick={()=>onAddRack(store.id)}>＋ Rack</button><button className="ingredient-visibility" onClick={()=>{setShowIngredients(!showIngredients);setSelectedIngredient("");}}>{showIngredients?"Hide ingredients":"Show ingredients"}</button></div>
      <div className="store-map-viewport" style={{aspectRatio:ratio}}><div ref={mapRef} className={`store-map ${selectedIngredient?"place-mode":""}`} style={{width:`${zoom*100}%`,height:`${zoom*100}%`}} onClick={mapClick} onPointerMove={moveDrag} onPointerUp={endDrag}>
        {rects.map((rack,index)=><div key={`${rack.name}-${index}`} data-rack-index={index} className={`map-object map-rack ${selectedRackIndex===index?"rack-selected":""}`} title={rack.name} style={{left:`${rack.x}%`,top:`${rack.y}%`,width:`${rack.w}%`,height:`${rack.h}%`}} onPointerDown={e=>beginDrag(e,index,"move")}><span className="map-rack-title">{rack.name}</span>{["n","e","s","w"].map(edge=><span key={edge} className={`resize-handle handle-${edge}`} onPointerDown={e=>beginDrag(e,index,edge)}/>)}</div>)}
        {showIngredients&&located.map(ingredient=><button key={ingredient.id} className={`map-object ingredient-marker ${selectedIngredient===ingredient.id?"marker-selected":""}`} style={{left:`${ingredient.storeLocations[store.id].x}%`,top:`${ingredient.storeLocations[store.id].y}%`}} onClick={e=>{e.stopPropagation();setSelectedIngredient(ingredient.id);setMode("place");}} title={ingredient.name}>{ingredient.name}</button>)}
        {(store.captions||[]).map(caption=><button key={caption.id} className={`map-object map-caption ${selectedCaption===caption.id?"caption-selected":""}`} style={{left:`${caption.x}%`,top:`${caption.y}%`,transform:`translate(-50%,-50%) rotate(${caption.rotation||0}deg)`}} onClick={e=>{e.stopPropagation();setSelectedCaption(caption.id);}} onDoubleClick={e=>{e.stopPropagation();const text=window.prompt("Caption text",caption.text);if(text?.trim())onUpdateStore(store.id,{captions:store.captions.map(c=>c.id===caption.id?{...c,text:text.trim()}:c)});}}>{caption.text}</button>)}
        <span className="map-endpoint entrance-point" style={mapEndpointStyle(entry)}><i/>ENTRANCE</span><span className="map-endpoint exit-point" style={mapEndpointStyle(exit)}><i/>EXIT</span>
        {selectedIngredient&&<div className="map-instruction">Click a rack edge to place {ingredients.find(i=>i.id===selectedIngredient)?.name}</div>}{!selectedIngredient&&mode!=="select"&&<div className="map-instruction">{mode==="caption"?"Click the floor to add a caption":"Click the store border to place the "+mode}</div>}
      </div></div>
      {selectedRack&&<form className="rack-edit-panel" onSubmit={e=>{e.preventDefault();onRenameRack(store.id,selectedRackIndex,rackNameDraft);}}><label>Rack name<input value={rackNameDraft} onChange={e=>setRackNameDraft(e.target.value)} aria-label="Rack name" /></label><button className="btn-outline" disabled={!rackNameDraft.trim()||rackNameDraft.trim()===selectedRack.name}>Rename</button><button type="button" className="btn-outline rack-remove-button" onClick={()=>{if(window.confirm(`Remove “${selectedRack.name}” and clear ${attachedIngredientCount} ingredient assignment${attachedIngredientCount===1?"":"s"} from this store?`)){onRemoveRack(store.id,selectedRackIndex);setSelectedRackIndex(null);}}}>Remove rack</button></form>}
      {selectedCaption&&<div className="caption-rotation"><label>Rotate selected caption <input type="range" min="-90" max="90" value={(store.captions||[]).find(c=>c.id===selectedCaption)?.rotation||0} onChange={e=>onUpdateStore(store.id,{captions:store.captions.map(c=>c.id===selectedCaption?{...c,rotation:Number(e.target.value)}:c)})}/></label><button onClick={()=>setMode("move-caption")}>Move caption</button><button onClick={()=>{const captions=store.captions.filter(c=>c.id!==selectedCaption);onUpdateStore(store.id,{captions});setSelectedCaption("");}}>Remove caption</button></div>}
      <div className="map-legend"><span><i className="legend-rack"/>Rack</span>{showIngredients&&<span><i className="legend-item"/>Ingredient</span>}<span>Drag rack bodies to move</span></div>
    </div>{showIngredients&&<aside className="map-inventory"><div className="inventory-heading"><p className="eyebrow">INGREDIENTS IN THIS STORE</p><small>Choose what’s available here, then click a rack edge to place it.</small></div>{ingredients.map(item=>{const position=item.storeLocations?.[store.id];const available=!!position;return <div className="inventory-row" key={item.id}><label><input type="checkbox" checked={available} onChange={e=>onAvailability(item.id,store.id,e.target.checked)}/><span>{item.name}</span></label>{available&&<button className="text-button" onClick={()=>{setSelectedIngredient(item.id);setMode("place");}}> {Number.isFinite(position.x)?"Move":"Place"}</button>}</div>;})}<small className="inventory-note">An ingredient can be mapped to several stores.</small></aside>}</div>
  </>;
}

function StoreCreateModal({ onSave }) {
  const [name,setName]=useState("");const [ratio,setRatio]=useState(1.55);const [mode,setMode]=useState("entrance");const [entrance,setEntrance]=useState(null);const [exit,setExit]=useState(null);
  function pick(event){const box=event.currentTarget.getBoundingClientRect();const x=(event.clientX-box.left)/box.width*100;const y=(event.clientY-box.top)/box.height*100;const points=[{d:y,x,y:0,edge:"top"},{d:100-y,x,y:100,edge:"bottom"},{d:x,x:0,y,edge:"left"},{d:100-x,x:100,y,edge:"right"}].sort((a,b)=>a.d-b.d);const p=points[0];(mode==="entrance"?setEntrance:setExit)({x:p.x,y:p.y,edge:p.edge});setMode(mode==="entrance"?"exit":"entrance");}
  return <form className="form-stack" onSubmit={e=>{e.preventDefault();if(!name.trim()||!entrance||!exit)return;onSave({name:name.trim(),ratio,entrance,exit});}}><label>Store name<input autoFocus value={name} onChange={e=>setName(e.target.value)} required placeholder="e.g. Market Hall"/></label><label className="ratio-control">Width to height <b>{ratio.toFixed(2)} : 1</b><input type="range" min="0.25" max="4" step="0.05" value={ratio} onChange={e=>setRatio(Number(e.target.value))}/></label><p className="hint">Click the floor border to set the {mode} point.</p><div className="new-store-map" style={{aspectRatio:ratio}} onClick={pick}>{entrance&&<span className="create-entry" style={mapEndpointStyle(entrance)}>IN</span>}{exit&&<span className="create-exit" style={mapEndpointStyle(exit)}>OUT</span>}<small>{entrance?"Now click the border for the exit":"Click the border for the entrance"}</small></div><button className="btn-primary" disabled={!entrance||!exit}>Create store map <span>→</span></button></form>;
}

function MealPlan({ data, extraWeeks, onWeeksChange, onEdit, onOpen, onRecipes }) {
  const [viewMode,setViewMode]=useState("calendar");
  const meals=new Map();
  for(const plan of data.plans){const recipe=data.recipes.find(item=>item.id===plan.recipeId);if(!recipe)continue;if(!meals.has(recipe.id))meals.set(recipe.id,{recipe,plans:[]});meals.get(recipe.id).plans.push(plan);}
  const rows=[...meals.values()].map(meal=>({...meal,plans:[...new Map(meal.plans.map(plan=>{const day=normalizePlanDay(plan.day);return [day,{...plan,day}];})).values()].sort((a,b)=>String(a.day).localeCompare(String(b.day)))})).sort((a,b)=>String(a.plans[0]?.day||"").localeCompare(String(b.plans[0]?.day||"")));
  const weekStart=mondayOfWeek();
  const dates=Array.from({length:7*(extraWeeks+1)},(_,index)=>{const day=new Date(weekStart);day.setDate(day.getDate()+index);return day;});
  const plansByDate=new Map(dates.map(date=>[localDateValue(date),[]]));
  for(const plan of data.plans){
    const key=normalizePlanDay(plan.day);
    if(plansByDate.has(key)&&!plansByDate.get(key).some(existing=>existing.recipeId===plan.recipeId))plansByDate.get(key).push({...plan,day:key});
  }
  const weeks=Array.from({length:extraWeeks+1},(_,index)=>dates.slice(index*7,index*7+7));
  return <><PageTitle eyebrow="THE WEEK AHEAD" title="Meal plan" detail="Meals planned for your household." action={<div className="meal-plan-actions"><div className="meal-plan-view-toggle"><button className={viewMode==="list"?"selected":""} onClick={()=>setViewMode("list")}>List</button><button className={viewMode==="calendar"?"selected":""} onClick={()=>setViewMode("calendar")}>Calendar</button></div><button className="btn-primary" onClick={onRecipes}>Browse recipes</button></div>} />{viewMode==="calendar"?<><div className="calendar-week-controls"><span>Extra full weeks</span><button disabled={extraWeeks<=0} onClick={()=>onWeeksChange(Math.max(0,extraWeeks-1))} aria-label="Show one fewer extra week">−</button><b>{extraWeeks}</b><button disabled={extraWeeks>=52} onClick={()=>onWeeksChange(Math.min(52,extraWeeks+1))} aria-label="Show one more extra week">＋</button><small>Showing this week and {extraWeeks} additional {extraWeeks===1?"week":"weeks"}</small></div>{weeks.map((week,index)=><section className="meal-calendar-week" key={index}><h2>{index===0?"This week":`Week ${index+1}`} <small>{week[0].toLocaleDateString(undefined,{month:"short",day:"numeric"})} – {week[6].toLocaleDateString(undefined,{month:"short",day:"numeric"})}</small></h2><div className="meal-calendar-grid">{week.map(day=>{const key=localDateValue(day);const plans=plansByDate.get(key)||[];return <section className="meal-calendar-day" key={key}><div className="meal-calendar-day-head"><b>{day.toLocaleDateString(undefined,{weekday:"short"})}</b><span>{day.toLocaleDateString(undefined,{month:"short",day:"numeric"})}</span></div>{plans.length?plans.map((plan,mealIndex)=>{const recipe=data.recipes.find(item=>item.id===plan.recipeId);if(!recipe)return null;const color=recipe.calendarColor||pickDistinctCalendarColor(data.recipes,data.plans,recipe.id);return <article role="button" tabIndex={0} aria-label={`Edit ${recipe.name} meal`} className="meal-calendar-entry" style={{"--meal-color":color}} key={`${plan.recipeId}-${mealIndex}`} onClick={()=>onEdit(recipe)} onKeyDown={event=>{if(event.key==="Enter"||event.key===" "){event.preventDefault();onEdit(recipe);}}}><button className="meal-calendar-name" onClick={event=>{event.stopPropagation();onOpen(recipe);}}>{recipe.name}</button><small>{plan.servings||recipe.servings} servings</small><span className="meal-calendar-edit">Click to edit</span></article>; }):<p className="meal-calendar-empty">—</p>}</section>;})}</div></section>)}</>:rows.length?<div className="meal-plan-list">{rows.map(({recipe,plans})=><article className="panel meal-plan-card" key={recipe.id}><div className="meal-plan-copy"><div><button className="meal-plan-recipe-link" onClick={()=>onOpen(recipe)}>{recipe.name} <span>↗</span></button><p>{recipe.description||"No description"}</p></div><span className="meal-plan-servings">{recipe.servings} servings</span></div><div className="meal-plan-dates"><span className="eyebrow">PLANNED DAYS</span><div>{plans.map(plan=><span className="meal-date-chip" key={`${recipe.id}-${plan.day}`}>{planDateParts(plan.day).full}</span>)}</div></div><div className="meal-plan-edit-row"><button className="btn-outline" onClick={()=>onEdit(recipe)}>Edit meal</button></div></article>)}</div>:<section className="panel meal-plan-empty"><h2>No meals planned yet</h2><p>Choose a recipe and add the days you want it planned for.</p><button className="btn-primary" onClick={onRecipes}>Browse recipes</button></section>}</>;
}

function History({ events }) { return <><PageTitle eyebrow="A RECORD OF THE LITTLE THINGS" title="Household history" detail="Lists change, plans shift. Here’s what happened along the way." /><section className="panel history-panel"><h2>Recent activity</h2><div className="timeline">{events.map((e,i) => <div className="history-entry" key={e.id}><span className={`timeline-dot ${i===0 ? "latest" : ""}`}/><div><b>{e.name}</b><p>{e.detail}</p><small>{new Date(e.at).toLocaleString(undefined, { dateStyle:"medium", timeStyle:"short" })}</small></div></div>)}</div></section></>; }

function MealPlanEditModal({ recipe, plans, onSave }) {
  const [days,setDays]=useState(()=>[...new Set(plans.map(plan=>normalizePlanDay(plan.day)))].sort());
  const [servings,setServings]=useState(recipe.servings||1);
  const [calendarColor,setCalendarColor]=useState(recipe.calendarColor||pickDistinctCalendarColor([],[],recipe.id));
  function submit(event){event.preventDefault();if(Number(servings)<1||!days.length)return;onSave({servings,days,calendarColor});}
  return <form className="form-stack" onSubmit={submit}><label>Default servings<input type="number" min="1" step="1" required value={servings} onChange={event=>setServings(event.target.value)}/></label><label className="calendar-color-field">Calendar color<input type="color" value={calendarColor} onChange={event=>setCalendarColor(event.target.value)}/></label><MealDaySelector days={days} setDays={setDays}/><button className="btn-primary" disabled={!days.length}>Save meal</button></form>;
}

function MealDaySelector({ days, setDays }) {
  const [pickerMode,setPickerMode]=useState("");
  const [candidate,setCandidate]=useState(localDateValue());
  const [rangeStart,setRangeStart]=useState(localDateValue());
  const [rangeEnd,setRangeEnd]=useState(localDateValue());
  const uniqueDays=[...new Set(days.map(normalizePlanDay))].sort();
  function addDay(){if(!candidate)return;setDays(current=>Array.from(new Set([...current.map(normalizePlanDay),candidate])).sort());setPickerMode("");}
  function addRange(){if(!rangeStart||!rangeEnd||rangeEnd<rangeStart)return;const cursor=new Date(`${rangeStart}T12:00:00`);const end=new Date(`${rangeEnd}T12:00:00`);const range=[];while(cursor<=end){range.push(localDateValue(cursor));cursor.setDate(cursor.getDate()+1);}setDays(current=>Array.from(new Set([...current.map(normalizePlanDay),...range])).sort());setPickerMode("");}
  return <div className="planning-days"><p className="eyebrow modal-label">MEAL DAYS</p>{uniqueDays.length?uniqueDays.map(day=>{const date=planDateParts(day);return <div className="planned-day" key={day}><b>{date.full}</b><button type="button" aria-label={`Remove ${date.full}`} onClick={()=>setDays(current=>[...new Set(current.map(normalizePlanDay))].filter(value=>value!==day))}>Remove</button></div>}):<p className="hint">No days added yet.</p>}
    {!pickerMode?<button type="button" className="text-button add-day" onClick={()=>setPickerMode("choose")}>＋ Add days</button>:pickerMode==="choose"?<div className="day-picker day-picker-panel"><p>How would you like to add days?</p><button type="button" className="btn-outline" onClick={()=>setPickerMode("specific")}>Specific day</button><button type="button" className="btn-outline" onClick={()=>{setRangeStart(candidate);setRangeEnd(candidate);setPickerMode("range");}}>Date range</button><button type="button" className="text-button" onClick={()=>setPickerMode("")}>Cancel</button></div>:pickerMode==="specific"?<div className="day-picker day-picker-panel"><label>Day<input type="date" value={candidate} onChange={event=>setCandidate(event.target.value)}/></label><button type="button" className="btn-outline" onClick={addDay}>Add day</button><button type="button" className="text-button" onClick={()=>setPickerMode("choose")}>Back</button><button type="button" className="text-button" onClick={()=>setPickerMode("")}>Cancel</button></div>:<div className="day-picker day-picker-panel"><label>From<input type="date" value={rangeStart} onChange={event=>{setRangeStart(event.target.value);if(rangeEnd<event.target.value)setRangeEnd(event.target.value);}}/></label><label>Through<input type="date" min={rangeStart} value={rangeEnd} onChange={event=>setRangeEnd(event.target.value)}/></label><button type="button" className="btn-outline" disabled={!rangeStart||!rangeEnd||rangeEnd<rangeStart} onClick={addRange}>Add range</button><button type="button" className="text-button" onClick={()=>setPickerMode("choose")}>Back</button><button type="button" className="text-button" onClick={()=>setPickerMode("")}>Cancel</button></div>}
  </div>;
}

function RecipeCreateModal({ ingredients, onSave, onCreateIngredient, initial }) {
  const [name, setName] = useState(initial?.name || "");
  const [description, setDescription] = useState(initial?.description || "");
  const [servings, setServings] = useState(initial?.servings || 2);
  const [photo, setPhoto] = useState(initial?.photo || "");
  const [photoError, setPhotoError] = useState("");
  const [rows, setRows] = useState(initial?.ingredients?.map(row=>({ingredientId:row.ingredientId,amount:row.amount??"",unit:row.unit||"",notes:row.notes||""})) || [{ ingredientId: ingredients[0]?.id || "", amount: "", unit: ingredients[0]?.defaultUnit || "", notes:"" }]);
  function patchRow(index, changes) { setRows(rows.map((row, i) => i === index ? { ...row, ...changes } : row)); }
  function choosePhoto(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) { setPhotoError("Choose an image file."); event.target.value = ""; return; }
    if (file.size > 3 * 1024 * 1024) { setPhotoError("Choose an image smaller than 3 MB."); event.target.value = ""; return; }
    const reader = new FileReader();
    reader.onload = () => { setPhoto(String(reader.result || "")); setPhotoError(""); };
    reader.onerror = () => setPhotoError("The image could not be read. Try another file.");
    reader.readAsDataURL(file);
  }
  function save(event) {
    event.preventDefault();
    const valid = rows.filter(row => row.ingredientId && (!row.unit || Number(row.amount) > 0));
    if (!name.trim() || !valid.length || Number(servings) < 1) return;
    onSave({ name: name.trim(), description: description.trim(), servings: Number(servings), photo: photo || null, ingredients: valid.map(row => ({ ingredientId: row.ingredientId, amount: row.unit ? Number(row.amount) : null, unit: row.unit, notes:row.notes.trim() })) });
  }
  return <form className="form-stack" onSubmit={save}>
    <label>Recipe name<input value={name} onChange={e => setName(e.target.value)} required /></label>
    <label>Description<input value={description} onChange={e => setDescription(e.target.value)} placeholder="Optional" /></label>
    <label>Servings<input type="number" min="1" value={servings} onChange={e => setServings(e.target.value)} required /></label>
    <label className="recipe-photo-field">Photo<input type="file" accept="image/*" onChange={choosePhoto} /><small>Image up to 3 MB.</small></label>
    {photo && <div className="recipe-photo-preview"><img src={photo} alt="Recipe preview" /><button type="button" className="text-button" onClick={() => setPhoto("")}>Remove photo</button></div>}
    {photoError && <p className="hint recipe-photo-error">{photoError}</p>}
    <div className="recipe-create-ingredients"><div className="mapped-title"><h3>Ingredients</h3><button type="button" className="text-button" onClick={() => setRows([...rows, { ingredientId: "", amount: "", unit: "", notes:"" }])}>＋ Add another</button></div>{rows.map((row, index) => <div className="create-ingredient-row" key={index}><IngredientPicker ingredients={ingredients} selectedId={row.ingredientId} onSelect={ingredient=>patchRow(index,{ingredientId:ingredient?.id||"",unit:ingredient?.defaultUnit||"",amount:ingredient?.defaultUnit?row.amount:""})} onCreate={onCreateIngredient} placeholder="Search ingredients" />{row.unit&&<input type="number" min="0" value={row.amount} onChange={e => patchRow(index, { amount: e.target.value })} placeholder="Amount"/>}<select value={row.unit} onChange={e => patchRow(index, { unit: e.target.value, amount:e.target.value?row.amount:"" })}>{unitOptions.map(unit => <option key={unit} value={unit}>{unit || "—"}</option>)}</select><input aria-label="Ingredient note" value={row.notes} onChange={e=>patchRow(index,{notes:e.target.value})} placeholder="Brand or note"/>{rows.length > 1 && <button type="button" className="remove-item" onClick={() => setRows(rows.filter((_, i) => i !== index))}>×</button>}</div>)}</div>
    <button className="btn-primary">{initial ? "Save changes" : "Save recipe"} <span>→</span></button>
    {!ingredients.length && <p className="hint">Add ingredients to your household list before creating a recipe.</p>}
  </form>;
}

function RecipeModal({ recipe, data, scale, setScale, days, setDays, buyAmounts, setBuyAmounts, selection, setSelection, onAdd }) {
  const previousScale = useRef(Number(scale));
  const toggleIngredient=id=>setSelection(selection.includes(id)?selection.filter(x=>x!==id):[...selection,id]);
  const ordered=[...recipe.ingredients].sort((a,b)=>Number(data.ingredients.find(i=>i.id===a.ingredientId)?.staple)-Number(data.ingredients.find(i=>i.id===b.ingredientId)?.staple));
  function requiredAmount(row, servings = scale) { return row.amount == null ? null : Math.round(row.amount * Number(servings) / recipe.servings * 100) / 100; }
  useEffect(() => {
    const oldScale = previousScale.current;
    const newScale = Number(scale);
    if (oldScale === newScale) return;
    setBuyAmounts(current => {
      const updated = { ...current };
      for (const row of recipe.ingredients) {
        const before = requiredAmount(row, oldScale);
        const after = requiredAmount(row, newScale);
        if (before == null || after == null) continue;
        const currentAmount = current[row.ingredientId];
        if (currentAmount == null || (currentAmount !== "" && Number(currentAmount) === before)) updated[row.ingredientId] = after;
      }
      return updated;
    });
    previousScale.current = newScale;
  }, [scale, recipe]);
  return <div className="recipe-modal"><p>{recipe.description}</p><div className="serving-control"><div><b>Servings</b><small>Ingredient amounts scale with your plan.</small></div><div><button onClick={()=>setScale(Math.max(1,Number(scale)-1))}>−</button><strong>{scale}</strong><button onClick={()=>setScale(Number(scale)+1)}>＋</button></div></div>
    <MealDaySelector days={days} setDays={setDays}/>
    <p className="eyebrow modal-label">INGREDIENTS · AMOUNT TO BUY</p><div className="recipe-ingredient-list">{ordered.map((row,index)=>{const ing=data.ingredients.find(i=>i.id===row.ingredientId);const required=requiredAmount(row);const selected=selection.includes(row.ingredientId);return <div className={`recipe-ingredient-row ${ing?.staple?"staple-row":""}`} key={`${row.ingredientId}-${index}`}><button className={`fake-check ${selected?"checked":""}`} aria-label={`Select ${ing?.name}`} onClick={()=>toggleIngredient(row.ingredientId)}>{selected?"✓":""}</button><span className="recipe-ingredient-name">{ing?.name}<small>{required==null?"Amount not specified":`${formatAmount(required,row.unit)} needed`}{ing?.staple?" · STAPLE":""}{row.notes?` · ${row.notes}`:""}</small></span>{selected&&row.unit&&<label className="recipe-add-amount">ADD<input aria-label={`Amount of ${ing?.name} to buy`} type="number" min="0" step="0.01" value={buyAmounts[row.ingredientId] ?? required ?? ""} onChange={e=>setBuyAmounts({...buyAmounts,[row.ingredientId]:e.target.value})}/></label>}</div>})}</div><p className="hint">Staples start unselected. Adjust the amount to buy as needed.</p><button className="btn-primary full" disabled={!days.length||!selection.length} onClick={onAdd}>Add {selection.length} ingredients to list <span>→</span></button></div>;
}

function Modal({ title, close, children }) { return <div className="modal-backdrop" onMouseDown={e => e.target === e.currentTarget && close()}><section className="modal"><div className="modal-head"><h2>{title}</h2><button onClick={close}>×</button></div>{children}</section></div>; }
function Empty({ text }) { return <div className="inline-empty">{text}</div>; }
