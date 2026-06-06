const LEVELS = ["PS", "MS", "GS"];
const MULTI_OPTIONS = ["PS-MS", "PS-GS", "MS-GS", "PS-MS-GS"];
const DEFAULT_MULTI_OPTIONS = ["PS-MS", "PS-GS", "MS-GS"];
const CONSTRAINT_PATTERNS = ["ANY", "PS", "MS", "GS", ...MULTI_OPTIONS];
const SAVE_VERSION = 3;
const STORAGE_KEY = "repartition-eleves-state-v1";

const state = getDefaultState();
let saveTimer = null;
let lastSolutions = [];
let selectedSolutionIndexes = new Set();

const resultLimitInput = document.querySelector("#resultLimit");
const classesList = document.querySelector("#classesList");
const constraintsList = document.querySelector("#constraintsList");
const resultsArea = document.querySelector("#resultsArea");
const comparisonArea = document.querySelector("#comparisonArea");
const messageArea = document.querySelector("#messageArea");

document.querySelector("#addClassButton").addEventListener("click", () => {
  const firstClassMax = state.classes[0] ? state.classes[0].maxStudents : 25;
  state.classes.push(makeClass(state.classes.length + 1, firstClassMax));
  renderClasses();
  renderConstraints();
  scheduleSave();
});

document.querySelector("#addConstraintButton").addEventListener("click", () => {
  const firstClass = state.classes[0];
  state.constraints.push({
    id: crypto.randomUUID(),
    classId: firstClass ? firstClass.id : "",
    pattern: "PS-MS",
    level: "MS",
    min: 6,
    max: 12,
  });
  renderConstraints();
  scheduleSave();
});

document.querySelector("#solveButton").addEventListener("click", solve);

resultLimitInput.addEventListener("change", () => {
  state.resultLimit = numberValue(resultLimitInput.value, 100);
  scheduleSave();
});

for (const input of document.querySelectorAll(".level-count")) {
  input.addEventListener("input", () => {
    state.levels[input.dataset.level] = numberValue(input.value, 0);
    scheduleSave();
  });
}

for (const input of document.querySelectorAll(".multi-minimum")) {
  input.addEventListener("input", () => {
    state.multiMinimums[input.dataset.level] = numberValue(input.value, 0);
    scheduleSave();
  });
}

function getDefaultState() {
  return {
    classes: [
      makeClass(1),
      makeClass(2),
      makeClass(3),
    ],
    levels: {
      PS: 24,
      MS: 24,
      GS: 24,
    },
    multiMinimums: {
      PS: 6,
      MS: 8,
      GS: 0,
    },
    constraints: [],
    resultLimit: 100,
  };
}

function makeClass(index, maxStudents = 25) {
  return {
    id: crypto.randomUUID(),
    name: `Classe ${index}`,
    maxStudents,
    allowSingle: true,
    allowMulti: true,
    allowedSingle: [...LEVELS],
    allowedMulti: [...DEFAULT_MULTI_OPTIONS],
  };
}

function loadSavedState() {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (!saved) return;

  try {
    const data = JSON.parse(saved);
    state.levels = normalizeLevels(data.levels);
    state.multiMinimums = normalizeMultiMinimums(data.multiMinimums);
    state.classes = normalizeClasses(data.classes, Number(data.version || 1) < SAVE_VERSION);
    state.constraints = normalizeConstraints(data.constraints, state.classes);
    state.resultLimit = [25, 50, 100].includes(Number(data.resultLimit)) ? Number(data.resultLimit) : state.resultLimit;
  } catch {
    localStorage.removeItem(STORAGE_KEY);
  }
}

function normalizeLevels(levels) {
  const normalized = { ...state.levels };
  for (const level of LEVELS) {
    normalized[level] = numberValue(levels && levels[level], normalized[level]);
  }
  return normalized;
}

function normalizeMultiMinimums(multiMinimums) {
  const normalized = { ...state.multiMinimums };
  for (const level of LEVELS) {
    normalized[level] = numberValue(multiMinimums && multiMinimums[level], normalized[level]);
  }
  return normalized;
}

function normalizeClasses(classes, migrateOldDefaults = false) {
  if (!Array.isArray(classes) || classes.length === 0) {
    return state.classes;
  }

  return classes.map((classItem, index) => {
    const allowedMulti = Array.isArray(classItem.allowedMulti)
      ? classItem.allowedMulti.filter((option) => MULTI_OPTIONS.includes(option))
      : [...DEFAULT_MULTI_OPTIONS];
    const wasOldAllMultiDefault = migrateOldDefaults
      && allowedMulti.length === MULTI_OPTIONS.length
      && MULTI_OPTIONS.every((option) => allowedMulti.includes(option));

    return {
      id: typeof classItem.id === "string" && classItem.id ? classItem.id : crypto.randomUUID(),
      name: typeof classItem.name === "string" && classItem.name.trim() ? classItem.name : `Classe ${index + 1}`,
      maxStudents: Math.max(1, numberValue(classItem.maxStudents, 25)),
      allowSingle: Boolean(classItem.allowSingle),
      allowMulti: Boolean(classItem.allowMulti),
      allowedSingle: Array.isArray(classItem.allowedSingle)
        ? classItem.allowedSingle.filter((level) => LEVELS.includes(level))
        : [...LEVELS],
      allowedMulti: wasOldAllMultiDefault ? [...DEFAULT_MULTI_OPTIONS] : allowedMulti,
    };
  });
}

function normalizeConstraints(constraints, classes) {
  if (!Array.isArray(constraints)) return [];
  const classIds = new Set(classes.map((classItem) => classItem.id));

  return constraints
    .map((constraint) => ({
      id: typeof constraint.id === "string" && constraint.id ? constraint.id : crypto.randomUUID(),
      classId: typeof constraint.classId === "string" ? constraint.classId : "",
      pattern: CONSTRAINT_PATTERNS.includes(constraint.pattern) ? constraint.pattern : "ANY",
      level: LEVELS.includes(constraint.level) ? constraint.level : "MS",
      min: numberValue(constraint.min, 0),
      max: constraint.max === null || constraint.max === "" || constraint.max === undefined
        ? null
        : numberValue(constraint.max, 0),
    }))
    .filter((constraint) => classIds.has(constraint.classId));
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 250);
}

function saveNow() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({
    version: SAVE_VERSION,
    classes: state.classes,
    levels: state.levels,
    multiMinimums: state.multiMinimums,
    constraints: state.constraints,
    resultLimit: state.resultLimit,
  }));
}

function applyStateToInputs() {
  resultLimitInput.value = String(state.resultLimit);

  for (const level of LEVELS) {
    const input = document.querySelector(`#level${level}`);
    input.value = state.levels[level];
  }

  for (const level of LEVELS) {
    const input = document.querySelector(`#multiMin${level}`);
    input.value = state.multiMinimums[level];
  }
}

function renderClasses() {
  classesList.replaceChildren();
  const template = document.querySelector("#classTemplate");

  state.classes.forEach((classItem, index) => {
    const node = template.content.firstElementChild.cloneNode(true);

    const nameInput = node.querySelector(".class-name");
    const maxInput = node.querySelector(".class-max");
    const allowSingle = node.querySelector(".allow-single");
    const allowMulti = node.querySelector(".allow-multi");
    const singleOptions = node.querySelector(".single-options");
    const multiOptions = node.querySelector(".multi-options");
    const removeButton = node.querySelector(".remove-class");
    const copyMaxButton = node.querySelector(".copy-max");

    nameInput.value = classItem.name;
    maxInput.value = classItem.maxStudents;
    allowSingle.checked = classItem.allowSingle;
    allowMulti.checked = classItem.allowMulti;
    removeButton.disabled = state.classes.length === 1;

    nameInput.addEventListener("input", () => {
      classItem.name = nameInput.value;
      renderConstraints();
      scheduleSave();
    });
    maxInput.addEventListener("input", () => {
      classItem.maxStudents = Math.max(1, numberValue(maxInput.value, 1));
      scheduleSave();
    });
    allowSingle.addEventListener("change", () => {
      classItem.allowSingle = allowSingle.checked;
      updateOptionState(singleOptions, allowSingle.checked);
      scheduleSave();
    });
    allowMulti.addEventListener("change", () => {
      classItem.allowMulti = allowMulti.checked;
      updateOptionState(multiOptions, allowMulti.checked);
      scheduleSave();
    });

    for (const checkbox of singleOptions.querySelectorAll("input")) {
      checkbox.checked = classItem.allowedSingle.includes(checkbox.value);
      checkbox.addEventListener("change", () => {
        classItem.allowedSingle = [...singleOptions.querySelectorAll("input:checked")].map((item) => item.value);
        scheduleSave();
      });
    }

    for (const checkbox of multiOptions.querySelectorAll("input")) {
      checkbox.checked = classItem.allowedMulti.includes(checkbox.value);
      checkbox.addEventListener("change", () => {
        classItem.allowedMulti = [...multiOptions.querySelectorAll("input:checked")].map((item) => item.value);
        scheduleSave();
      });
    }

    updateOptionState(singleOptions, classItem.allowSingle);
    updateOptionState(multiOptions, classItem.allowMulti);

    copyMaxButton.addEventListener("click", () => {
      const value = Math.max(1, numberValue(maxInput.value, 1));
      state.classes.forEach((item) => {
        item.maxStudents = value;
      });
      renderClasses();
      scheduleSave();
    });

    removeButton.addEventListener("click", () => {
      state.classes.splice(index, 1);
      state.constraints = state.constraints.filter((constraint) => constraint.classId !== classItem.id);
      renderClasses();
      renderConstraints();
      scheduleSave();
    });

    classesList.appendChild(node);
  });
}

function updateOptionState(container, enabled) {
  container.classList.toggle("is-disabled", !enabled);
  for (const checkbox of container.querySelectorAll("input")) {
    checkbox.disabled = !enabled;
  }
}

function renderConstraints() {
  constraintsList.replaceChildren();

  if (state.constraints.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty-state";
    empty.textContent = "Aucune contrainte.";
    constraintsList.appendChild(empty);
    return;
  }

  const template = document.querySelector("#constraintTemplate");

  state.constraints.forEach((constraint, index) => {
    const node = template.content.firstElementChild.cloneNode(true);
    const classSelect = node.querySelector(".constraint-class");
    const patternSelect = node.querySelector(".constraint-pattern");
    const levelField = node.querySelector(".constraint-level-field");
    const levelSelect = node.querySelector(".constraint-level");
    const minInput = node.querySelector(".constraint-min");
    const maxInput = node.querySelector(".constraint-max");
    const removeButton = node.querySelector(".remove-constraint");

    for (const classItem of state.classes) {
      const option = document.createElement("option");
      option.value = classItem.id;
      option.textContent = classItem.name || "Classe";
      classSelect.appendChild(option);
    }

    classSelect.value = constraint.classId;
    patternSelect.value = constraint.pattern;
    updateConstraintLevelOptions(constraint, levelSelect, levelField);
    minInput.value = constraint.min;
    maxInput.value = constraint.max ?? "";

    classSelect.addEventListener("change", () => {
      constraint.classId = classSelect.value;
      scheduleSave();
    });
    patternSelect.addEventListener("change", () => {
      constraint.pattern = patternSelect.value;
      updateConstraintLevelOptions(constraint, levelSelect, levelField);
      scheduleSave();
    });
    levelSelect.addEventListener("change", () => {
      constraint.level = levelSelect.value;
      scheduleSave();
    });
    minInput.addEventListener("input", () => {
      constraint.min = numberValue(minInput.value, 0);
      scheduleSave();
    });
    maxInput.addEventListener("input", () => {
      constraint.max = maxInput.value === "" ? null : numberValue(maxInput.value, 0);
      scheduleSave();
    });
    removeButton.addEventListener("click", () => {
      state.constraints.splice(index, 1);
      renderConstraints();
      scheduleSave();
    });

    constraintsList.appendChild(node);
  });
}

function getLevelsForConstraintPattern(pattern) {
  if (pattern === "ANY") {
    return [...LEVELS];
  }
  return pattern.split("-").filter((level) => LEVELS.includes(level));
}

function updateConstraintLevelOptions(constraint, levelSelect, levelField) {
  const levels = getLevelsForConstraintPattern(constraint.pattern);
  const currentLevel = levels.includes(constraint.level) ? constraint.level : levels[0];

  levelSelect.replaceChildren();
  for (const level of levels) {
    const option = document.createElement("option");
    option.value = level;
    option.textContent = level;
    levelSelect.appendChild(option);
  }

  constraint.level = currentLevel;
  levelSelect.value = currentLevel;
  levelField.classList.toggle("is-hidden", levels.length === 1);
}

function numberValue(value, fallback) {
  const number = Number.parseInt(value, 10);
  return Number.isFinite(number) ? Math.max(0, number) : fallback;
}

function collectPayload() {
  return {
    classes: state.classes,
    levels: state.levels,
    multiMinimums: state.multiMinimums,
    constraints: state.constraints,
    limit: state.resultLimit,
  };
}

async function solve() {
  setMessage("", "");
  comparisonArea.replaceChildren();
  selectedSolutionIndexes = new Set();
  resultsArea.innerHTML = "<p class=\"empty-state\">Calcul en cours...</p>";
  saveNow();

  try {
    const response = await fetch("/api/solve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(collectPayload()),
    });
    const data = await response.json();

    if (!response.ok || data.error) {
      throw new Error(data.error || "Erreur de calcul.");
    }

    renderResults(data);
  } catch (error) {
    lastSolutions = [];
    resultsArea.innerHTML = "";
    setMessage(error.message, "is-danger");
  }
}

function renderResults(data) {
  resultsArea.replaceChildren();
  lastSolutions = data.solutions || [];

  if (data.errors && data.errors.length > 0) {
    setMessage(data.errors.join(" "), "is-warning");
    resultsArea.innerHTML = "<p class=\"empty-state\">Aucun résultat.</p>";
    return;
  }

  if (!data.solutions || data.solutions.length === 0) {
    resultsArea.innerHTML = "<p class=\"empty-state\">Aucune répartition compatible.</p>";
    return;
  }

  const summary = document.createElement("p");
  summary.className = "result-meta";
  const groups = groupSolutionsByLevels(data.solutions);
  summary.textContent = `${data.solutions.length} variante(s), ${groups.length} répartition(s) de niveaux, ${data.checked} combinaison(s) testée(s).`;
  resultsArea.appendChild(summary);

  groups.forEach((group, index) => {
    resultsArea.appendChild(renderSolutionGroup(group, index));
  });
}

function groupSolutionsByLevels(solutions) {
  const groupsByKey = new Map();

  solutions.forEach((solution, index) => {
    const key = solution.classes.map((classItem) => classItem.pattern.join("-")).join("|");

    if (!groupsByKey.has(key)) {
      groupsByKey.set(key, {
        key,
        firstIndex: index,
        classPatterns: solution.classes.map((classItem) => ({
          name: classItem.name,
          maxStudents: classItem.maxStudents,
          pattern: classItem.pattern,
        })),
        variants: [],
      });
    }

    const group = groupsByKey.get(key);
    group.variants.push({ solution, index });
  });

  return [...groupsByKey.values()].sort((left, right) => {
    if (left.firstIndex !== right.firstIndex) {
      return left.firstIndex - right.firstIndex;
    }
    return left.variants.length - right.variants.length;
  });
}

function renderSolutionGroup(group, groupIndex) {
  const details = document.createElement("details");
  details.className = "solution-group";

  const summary = document.createElement("summary");
  summary.className = "solution-group-summary";

  const title = document.createElement("div");
  title.innerHTML = `
    <div class="result-title">Répartition ${groupIndex + 1}</div>
    <div class="result-meta">${group.variants.length} variante(s)</div>
  `;
  summary.appendChild(title);

  const patternList = document.createElement("div");
  patternList.className = "pattern-list";
  for (const classItem of group.classPatterns) {
    const item = document.createElement("span");
    item.className = "pattern-pill";
    item.textContent = `${classItem.name}: ${classItem.pattern.join(" / ")}`;
    patternList.appendChild(item);
  }
  summary.appendChild(patternList);
  details.appendChild(summary);

  details.appendChild(renderPatternTable(group.classPatterns));

  const variants = document.createElement("div");
  variants.className = "variant-list";
  for (const variant of group.variants) {
    variants.appendChild(renderSolution(variant.solution, variant.index, true));
  }
  details.appendChild(variants);

  return details;
}

function renderPatternTable(classPatterns) {
  const wrap = document.createElement("div");
  wrap.className = "table-wrap pattern-table";
  wrap.innerHTML = `
    <table class="table is-fullwidth is-hoverable">
      <thead>
        <tr>
          <th>Classe</th>
          <th>Niveaux</th>
          <th>Maximum</th>
        </tr>
      </thead>
      <tbody></tbody>
    </table>
  `;

  const tbody = wrap.querySelector("tbody");
  for (const classItem of classPatterns) {
    const row = document.createElement("tr");
    row.innerHTML = `
      <td>${escapeHtml(classItem.name)}</td>
      <td>${classItem.pattern.join(" / ")}</td>
      <td>${classItem.maxStudents}</td>
    `;
    tbody.appendChild(row);
  }

  return wrap;
}

function renderSolution(solution, index, isVariant = false) {
  const article = document.createElement("article");
  article.className = isVariant ? "result-item variant-item" : "result-item";

  const header = document.createElement("div");
  header.className = "result-header";
  header.innerHTML = `
      <div>
        <div class="result-title">${isVariant ? "Variante" : "Résultat"} ${index + 1}</div>
      </div>
  `;

  const compareLabel = document.createElement("label");
  compareLabel.className = "checkbox compare-toggle";
  compareLabel.innerHTML = `<input type="checkbox" /> Comparer`;
  const compareInput = compareLabel.querySelector("input");
  compareInput.addEventListener("change", () => {
    if (compareInput.checked) {
      selectedSolutionIndexes.add(index);
    } else {
      selectedSolutionIndexes.delete(index);
    }
    renderComparison();
  });

  header.appendChild(compareLabel);
  article.appendChild(header);

  const wrap = document.createElement("div");
  wrap.className = "table-wrap";
  wrap.innerHTML = `
    <table class="table is-fullwidth is-striped is-hoverable">
      <thead>
        <tr>
          <th>Classe</th>
          <th>Total</th>
          <th>PS</th>
          <th>MS</th>
          <th>GS</th>
          <th>Niveaux</th>
        </tr>
      </thead>
      <tbody></tbody>
    </table>
  `;

  const tbody = wrap.querySelector("tbody");
  for (const classItem of solution.classes) {
    const row = document.createElement("tr");
    row.innerHTML = `
      <td>${escapeHtml(classItem.name)}</td>
      <td>${classItem.total} / ${classItem.maxStudents}</td>
      <td>${classItem.levels.PS}</td>
      <td>${classItem.levels.MS}</td>
      <td>${classItem.levels.GS}</td>
      <td>${classItem.pattern.join(" / ")}</td>
    `;
    tbody.appendChild(row);
  }

  article.appendChild(wrap);
  return article;
}

function renderComparison() {
  comparisonArea.replaceChildren();
  const indexes = [...selectedSolutionIndexes].sort((left, right) => left - right);

  if (indexes.length < 2) {
    return;
  }

  const selected = indexes.map((index) => ({
    rank: index + 1,
    solution: lastSolutions[index],
    metrics: getSolutionMetrics(lastSolutions[index]),
  }));

  const panel = document.createElement("article");
  panel.className = "comparison-panel";

  const header = document.createElement("div");
  header.className = "panel-heading-line";
  header.innerHTML = `<h3 class="title is-6">Comparaison</h3>`;

  const clearButton = document.createElement("button");
  clearButton.className = "button is-small";
  clearButton.type = "button";
  clearButton.textContent = "Effacer";
  clearButton.addEventListener("click", () => {
    selectedSolutionIndexes = new Set();
    for (const checkbox of document.querySelectorAll(".compare-toggle input")) {
      checkbox.checked = false;
    }
    renderComparison();
  });
  header.appendChild(clearButton);
  panel.appendChild(header);

  const wrap = document.createElement("div");
  wrap.className = "table-wrap";
  const table = document.createElement("table");
  table.className = "table is-fullwidth is-bordered is-hoverable comparison-table";

  const thead = document.createElement("thead");
  const headerRow = document.createElement("tr");
  headerRow.innerHTML = "<th>Critère</th>";
  for (const item of selected) {
    headerRow.innerHTML += `<th>Résultat ${item.rank}</th>`;
  }
  thead.appendChild(headerRow);
  table.appendChild(thead);

  const tbody = document.createElement("tbody");
  addComparisonRow(tbody, "Écart classes", selected.map((item) => `${item.metrics.spread} élève(s)`));
  addComparisonRow(tbody, "Niveau unique", selected.map((item) => `${item.metrics.singleLevelClasses} classe(s)`));
  addComparisonRow(tbody, "Multi-niveau", selected.map((item) => `${item.metrics.multiLevelClasses} classe(s)`));

  const classCount = Math.max(...selected.map((item) => item.solution.classes.length));
  for (let classIndex = 0; classIndex < classCount; classIndex += 1) {
    addComparisonRow(tbody, `Classe ${classIndex + 1}`, selected.map((item) => {
      const classItem = item.solution.classes[classIndex];
      if (!classItem) return "";
      return `${classItem.total}/${classItem.maxStudents} - PS ${classItem.levels.PS}, MS ${classItem.levels.MS}, GS ${classItem.levels.GS} (${classItem.pattern.join("/")})`;
    }));
  }

  table.appendChild(tbody);
  wrap.appendChild(table);
  panel.appendChild(wrap);
  comparisonArea.appendChild(panel);
}

function getSolutionMetrics(solution) {
  const totals = solution.classes.map((classItem) => classItem.total);
  return {
    spread: Math.max(...totals) - Math.min(...totals),
    singleLevelClasses: solution.classes.filter((classItem) => classItem.pattern.length === 1).length,
    multiLevelClasses: solution.classes.filter((classItem) => classItem.pattern.length > 1).length,
  };
}

function addComparisonRow(tbody, label, values) {
  const row = document.createElement("tr");
  row.innerHTML = `<th>${escapeHtml(label)}</th>`;
  for (const value of values) {
    const cell = document.createElement("td");
    cell.textContent = value;
    row.appendChild(cell);
  }
  tbody.appendChild(row);
}

function setMessage(text, type) {
  messageArea.innerHTML = "";
  if (!text) return;

  const message = document.createElement("div");
  message.className = `notification ${type}`;
  message.textContent = text;
  messageArea.appendChild(message);
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&#039;");
}

loadSavedState();
applyStateToInputs();
renderClasses();
renderConstraints();
saveNow();
solve();
