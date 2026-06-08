/**
 * @typedef {Object} Classroom
 * @property {string} id Identifiant stable de la classe.
 * @property {string} name Nom affiché dans l'interface.
 * @property {number} maxStudents Nombre maximum d'élèves.
 * @property {boolean} allowSingle Autorise les niveaux uniques.
 * @property {boolean} allowMulti Autorise les multi-niveaux.
 * @property {string[]} allowedSingle Niveaux uniques autorisés.
 * @property {string[]} allowedMulti Combinaisons multi-niveaux autorisées.
 */

/**
 * @typedef {Object} Constraint
 * @property {string} id Identifiant de la contrainte.
 * @property {string} classroomId Identifiant de la classe concernée.
 * @property {string} pattern Configuration visée : ANY, PS, PS-MS, etc.
 * @property {string} level Niveau concerné par le minimum ou maximum.
 * @property {number} min Nombre minimum d'élèves.
 * @property {number|null} max Nombre maximum d'élèves, ou null si libre.
 */

/**
 * @typedef {Object} AppState
 * @property {Classroom[]} classrooms Liste des classes configurées.
 * @property {Object.<string, number>} levels Effectifs prévus par niveau.
 * @property {Object.<string, number>} multiMinimums Minimums par niveau en multi-niveau.
 * @property {{enabled: boolean, tolerance: number}} balance Critère d'équilibre entre classes.
 * @property {Constraint[]} constraints Contraintes ajoutées par l'utilisateur.
 * @property {number} resultLimit Nombre maximum de variantes affichées.
 */

/**
 * Niveaux manipulés par l'outil.
 * Toute la logique de calcul s'appuie sur ces trois codes.
 */
const LEVELS = ["PS", "MS", "GS"];

/**
 * Correspondance entre une clé de configuration et les niveaux qu'elle contient.
 */
const MULTI_PATTERNS = {
  "PS-MS": ["PS", "MS"],
  "PS-GS": ["PS", "GS"],
  "MS-GS": ["MS", "GS"],
  "PS-MS-GS": ["PS", "MS", "GS"],
};

/**
 * Liste des multi-niveaux proposés dans l'interface.
 */
const MULTI_OPTIONS = ["PS-MS", "PS-GS", "MS-GS", "PS-MS-GS"];

/**
 * Multi-niveaux cochés au premier lancement.
 * Le triple niveau est volontairement exclu par défaut.
 */
const DEFAULT_MULTI_OPTIONS = ["PS-MS", "PS-GS", "MS-GS"];

/**
 * Configurations utilisables par les contraintes conditionnelles.
 */
const CONSTRAINT_PATTERNS = ["ANY", "PS", "MS", "GS", ...MULTI_OPTIONS];

/**
 * Version du format sauvegardé dans le navigateur.
 * Elle permet de migrer doucement les anciennes données locales.
 */
const SAVE_VERSION = 3;

/**
 * Limite de sécurité pour éviter de bloquer le navigateur sur une recherche trop large.
 */
const SEARCH_LIMIT = 10000000;

/**
 * Clé de stockage utilisée dans localStorage.
 */
const STORAGE_KEY = "repartition-eleves-state-v1";

/**
 * Etat courant de l'application.
 * L'interface et le calcul partent toujours de cet objet unique.
 * @type {AppState}
 */
const state = getDefaultState();

/**
 * Identifiant du délai de sauvegarde automatique.
 * Il sert à éviter d'écrire dans localStorage à chaque frappe.
 * @type {number|null}
 */
let saveTimer = null;

/**
 * Dernières solutions calculées, utilisées notamment pour la comparaison.
 * @type {Array}
 */
let lastSolutions = [];

/**
 * Indices des variantes cochées pour comparaison.
 * @type {Set<number>}
 */
let selectedSolutionIndexes = new Set();

/**
 * Worker utilisé pour exécuter la recherche sans bloquer l'interface.
 * @type {Worker|null}
 */
let solverWorker = null;

/**
 * Identifiant du dernier calcul demandé.
 * Il permet d'ignorer une réponse devenue obsolète.
 */
let currentSolveToken = 0;

/**
 * Raccourcis vers les principales zones de la page.
 * Ces constantes évitent de chercher les mêmes éléments plusieurs fois.
 */
const resultLimitInput = document.querySelector("#resultLimit");
const solveButton = document.querySelector("#solveButton");
const balanceEnabledInput = document.querySelector("#balanceEnabled");
const balanceToleranceInput = document.querySelector("#balanceTolerance");
const balanceToleranceValue = document.querySelector("#balanceToleranceValue");
const balanceGaugeField = document.querySelector("#balanceGaugeField");
const classroomsList = document.querySelector("#classroomsList");
const constraintsList = document.querySelector("#constraintsList");
const resultsArea = document.querySelector("#resultsArea");
const comparisonArea = document.querySelector("#comparisonArea");
const messageArea = document.querySelector("#messageArea");

// Chaque action utilisateur modifie l'état, rafraîchit l'affichage utile, puis sauvegarde.
document.querySelector("#addClassroomButton").addEventListener("click", () => {
  const firstClassroomMax = state.classrooms[0] ? state.classrooms[0].maxStudents : 30;
  state.classrooms.push(makeClassroom(state.classrooms.length + 1, firstClassroomMax));
  renderClassrooms();
  renderConstraints();
  scheduleSave();
});

document.querySelector("#addConstraintButton").addEventListener("click", () => {
  const firstClassroom = state.classrooms[0];
  // Cas courant proposé par défaut : une contrainte sur les MS en double niveau PS / MS.
  state.constraints.push({
    id: createId(),
    classroomId: firstClassroom ? firstClassroom.id : "",
    pattern: "PS-MS",
    level: "MS",
    min: 6,
    max: 12,
  });
  renderConstraints();
  scheduleSave();
});

solveButton.addEventListener("click", () => solve({ shouldScroll: true }));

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

balanceEnabledInput.addEventListener("change", () => {
  state.balance.enabled = balanceEnabledInput.checked;
  updateBalanceControls();
  scheduleSave();
});

balanceToleranceInput.addEventListener("input", () => {
  state.balance.tolerance = numberValue(balanceToleranceInput.value, 3);
  updateBalanceControls();
  scheduleSave();
});

/**
 * Crée l'état initial utilisé au premier lancement.
 *
 * @returns {AppState} Etat par défaut de l'application.
 */
function getDefaultState() {
  return {
    classrooms: [
      makeClassroom(1),
      makeClassroom(2),
      makeClassroom(3),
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
    balance: {
      enabled: true,
      tolerance: 3,
    },
    constraints: [],
    resultLimit: 100,
  };
}

/**
 * Crée une classe avec ses options par défaut.
 *
 * @param {number} index Position de la classe, utilisée pour générer le nom.
 * @param {number} [maxStudents=30] Capacité maximale initiale.
 * @returns {Classroom} Nouvelle classe prête à être affichée.
 */
function makeClassroom(index, maxStudents = 30) {
  return {
    id: createId(),
    name: `Classe ${index}`,
    maxStudents,
    allowSingle: true,
    allowMulti: true,
    allowedSingle: [...LEVELS],
    allowedMulti: [...DEFAULT_MULTI_OPTIONS],
  };
}

/**
 * Génère un identifiant stable.
 *
 * @returns {string} Identifiant utilisable pour relier classes et contraintes.
 */
function createId() {
  if (window.crypto && typeof window.crypto.randomUUID === "function") {
    return window.crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/**
 * Lit la sauvegarde locale si elle existe.
 *
 * @returns {string|null} JSON sauvegardé, ou null si rien n'est disponible.
 */
function readSavedState() {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

/**
 * Ecrit la sauvegarde locale silencieusement.
 * La page reste utilisable même si le navigateur refuse localStorage.
 *
 * @param {string} data Données JSON à conserver.
 * @returns {void}
 */
function writeSavedState(data) {
  try {
    localStorage.setItem(STORAGE_KEY, data);
  } catch {
    // La page reste utilisable même si le navigateur bloque le stockage local.
  }
}

/**
 * Efface la sauvegarde locale.
 *
 * @returns {void}
 */
function clearSavedState() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Rien à faire si le stockage local est indisponible.
  }
}

/**
 * Recharge les données sauvegardées dans l'état courant.
 * Les anciennes clés restent acceptées pour ne pas perdre les données déjà saisies.
 *
 * @returns {void}
 */
function loadSavedState() {
  const saved = readSavedState();
  if (!saved) return;

  try {
    const data = JSON.parse(saved);
    state.levels = normalizeLevels(data.levels);
    state.multiMinimums = normalizeMultiMinimums(data.multiMinimums);
    state.balance = normalizeBalance(data.balance);
    // Compatibilité avec les anciennes sauvegardes, qui utilisaient encore le nom "classes".
    state.classrooms = normalizeClassrooms(data.classrooms || data.classes, Number(data.version || 1) < SAVE_VERSION);
    state.constraints = normalizeConstraints(data.constraints, state.classrooms);
    state.resultLimit = [25, 50, 100].includes(Number(data.resultLimit)) ? Number(data.resultLimit) : state.resultLimit;
  } catch {
    clearSavedState();
  }
}

/**
 * Sécurise les effectifs prévus par niveau.
 *
 * @param {Object.<string, number>|undefined} levels Valeurs issues de la sauvegarde.
 * @returns {Object.<string, number>} Effectifs complets et numériques.
 */
function normalizeLevels(levels) {
  const normalized = { ...state.levels };
  for (const level of LEVELS) {
    normalized[level] = numberValue(levels && levels[level], normalized[level]);
  }
  return normalized;
}

/**
 * Sécurise les minimums demandés en multi-niveau.
 *
 * @param {Object.<string, number>|undefined} multiMinimums Valeurs issues de la sauvegarde.
 * @returns {Object.<string, number>} Minimums complets et numériques.
 */
function normalizeMultiMinimums(multiMinimums) {
  const normalized = { ...state.multiMinimums };
  for (const level of LEVELS) {
    normalized[level] = numberValue(multiMinimums && multiMinimums[level], normalized[level]);
  }
  return normalized;
}

/**
 * Sécurise le critère d'équilibre sauvegardé.
 *
 * @param {{enabled?: boolean, tolerance?: number}|undefined} balance Valeurs issues de la sauvegarde.
 * @returns {{enabled: boolean, tolerance: number}} Critère d'équilibre normalisé.
 */
function normalizeBalance(balance) {
  return {
    enabled: balance ? Boolean(balance.enabled) : true,
    tolerance: Math.min(6, numberValue(balance && balance.tolerance, 3)),
  };
}

/**
 * Sécurise les classes sauvegardées.
 *
 * @param {Array|undefined} classrooms Classes issues de la sauvegarde.
 * @param {boolean} [migrateOldDefaults=false] Indique si d'anciens choix par défaut doivent être migrés.
 * @returns {Classroom[]} Classes normalisées.
 */
function normalizeClassrooms(classrooms, migrateOldDefaults = false) {
  if (!Array.isArray(classrooms) || classrooms.length === 0) {
    return state.classrooms;
  }

  return classrooms.map((classroom, index) => {
    const allowedMulti = Array.isArray(classroom.allowedMulti)
      ? classroom.allowedMulti.filter((option) => MULTI_OPTIONS.includes(option))
      : [...DEFAULT_MULTI_OPTIONS];
    const wasOldAllMultiDefault = migrateOldDefaults
      && allowedMulti.length === MULTI_OPTIONS.length
      && MULTI_OPTIONS.every((option) => allowedMulti.includes(option));

    return {
      id: typeof classroom.id === "string" && classroom.id ? classroom.id : createId(),
      name: typeof classroom.name === "string" && classroom.name.trim() ? classroom.name : `Classe ${index + 1}`,
      maxStudents: Math.max(1, numberValue(classroom.maxStudents, 30)),
      allowSingle: Boolean(classroom.allowSingle),
      allowMulti: Boolean(classroom.allowMulti),
      allowedSingle: Array.isArray(classroom.allowedSingle)
        ? classroom.allowedSingle.filter((level) => LEVELS.includes(level))
        : [...LEVELS],
      allowedMulti: wasOldAllMultiDefault ? [...DEFAULT_MULTI_OPTIONS] : allowedMulti,
    };
  });
}

/**
 * Sécurise les contraintes sauvegardées et supprime celles qui ciblent une classe inexistante.
 *
 * @param {Array|undefined} constraints Contraintes issues de la sauvegarde.
 * @param {Classroom[]} classrooms Classes actuellement connues.
 * @returns {Constraint[]} Contraintes normalisées.
 */
function normalizeConstraints(constraints, classrooms) {
  if (!Array.isArray(constraints)) return [];
  const classroomIds = new Set(classrooms.map((classroom) => classroom.id));

  return constraints
    .map((constraint) => ({
      id: typeof constraint.id === "string" && constraint.id ? constraint.id : createId(),
      classroomId: typeof constraint.classroomId === "string"
        ? constraint.classroomId
        : typeof constraint.classId === "string" ? constraint.classId : "",
      pattern: CONSTRAINT_PATTERNS.includes(constraint.pattern) ? constraint.pattern : "ANY",
      level: LEVELS.includes(constraint.level) ? constraint.level : "MS",
      min: numberValue(constraint.min, 0),
      max: constraint.max === null || constraint.max === "" || constraint.max === undefined
        ? null
        : numberValue(constraint.max, 0),
    }))
    .filter((constraint) => classroomIds.has(constraint.classroomId));
}

/**
 * Programme une sauvegarde automatique légèrement différée.
 * Cela évite une écriture locale à chaque caractère tapé.
 *
 * @returns {void}
 */
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 250);
}

/**
 * Sauvegarde immédiatement l'état courant dans le navigateur.
 *
 * @returns {void}
 */
function saveNow() {
  writeSavedState(JSON.stringify({
    version: SAVE_VERSION,
    classrooms: state.classrooms,
    levels: state.levels,
    multiMinimums: state.multiMinimums,
    balance: state.balance,
    constraints: state.constraints,
    resultLimit: state.resultLimit,
  }));
}

/**
 * Reporte les valeurs de l'état dans les champs fixes de la page.
 *
 * @returns {void}
 */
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

  updateBalanceControls();
}

/**
 * Synchronise l'affichage du critère d'équilibre.
 * La jauge est visible seulement si la case est cochée.
 *
 * @returns {void}
 */
function updateBalanceControls() {
  balanceEnabledInput.checked = state.balance.enabled;
  balanceToleranceInput.value = String(state.balance.tolerance);
  balanceToleranceValue.value = String(state.balance.tolerance);
  balanceToleranceValue.textContent = String(state.balance.tolerance);
  balanceGaugeField.classList.toggle("is-hidden", !state.balance.enabled);
}

/**
 * Reconstruit toute la liste des classes à partir de l'état courant.
 * Les événements de chaque champ sont recréés en même temps que les lignes.
 *
 * @returns {void}
 */
function renderClassrooms() {
  classroomsList.replaceChildren();
  const template = document.querySelector("#classroomTemplate");

  state.classrooms.forEach((classroom, index) => {
    const node = template.content.firstElementChild.cloneNode(true);

    const nameInput = node.querySelector(".classroom-name");
    const maxInput = node.querySelector(".classroom-max");
    const allowSingle = node.querySelector(".allow-single");
    const allowMulti = node.querySelector(".allow-multi");
    const singleOptions = node.querySelector(".single-options");
    const multiOptions = node.querySelector(".multi-options");
    const removeButton = node.querySelector(".remove-classroom");
    const copyMaxButton = node.querySelector(".copy-max");

    nameInput.value = classroom.name;
    maxInput.value = classroom.maxStudents;
    allowSingle.checked = classroom.allowSingle;
    allowMulti.checked = classroom.allowMulti;
    removeButton.disabled = state.classrooms.length === 1;

    nameInput.addEventListener("input", () => {
      classroom.name = nameInput.value;
      renderConstraints();
      scheduleSave();
    });
    maxInput.addEventListener("input", () => {
      classroom.maxStudents = Math.max(1, numberValue(maxInput.value, 1));
      scheduleSave();
    });
    allowSingle.addEventListener("change", () => {
      classroom.allowSingle = allowSingle.checked;
      updateOptionState(singleOptions, allowSingle.checked);
      scheduleSave();
    });
    allowMulti.addEventListener("change", () => {
      classroom.allowMulti = allowMulti.checked;
      updateOptionState(multiOptions, allowMulti.checked);
      scheduleSave();
    });

    for (const checkbox of singleOptions.querySelectorAll("input")) {
      checkbox.checked = classroom.allowedSingle.includes(checkbox.value);
      checkbox.addEventListener("change", () => {
        classroom.allowedSingle = [...singleOptions.querySelectorAll("input:checked")].map((item) => item.value);
        scheduleSave();
      });
    }

    for (const checkbox of multiOptions.querySelectorAll("input")) {
      checkbox.checked = classroom.allowedMulti.includes(checkbox.value);
      checkbox.addEventListener("change", () => {
        classroom.allowedMulti = [...multiOptions.querySelectorAll("input:checked")].map((item) => item.value);
        scheduleSave();
      });
    }

    updateOptionState(singleOptions, classroom.allowSingle);
    updateOptionState(multiOptions, classroom.allowMulti);

    copyMaxButton.addEventListener("click", () => {
      const value = Math.max(1, numberValue(maxInput.value, 1));
      state.classrooms.forEach((item) => {
        item.maxStudents = value;
      });
      renderClassrooms();
      scheduleSave();
    });

    removeButton.addEventListener("click", () => {
      state.classrooms.splice(index, 1);
      state.constraints = state.constraints.filter((constraint) => constraint.classroomId !== classroom.id);
      renderClassrooms();
      renderConstraints();
      scheduleSave();
    });

    classroomsList.appendChild(node);
  });
}

/**
 * Active ou désactive une zone d'options et ses cases à cocher.
 *
 * @param {HTMLElement} container Zone qui contient les options.
 * @param {boolean} enabled Indique si les options doivent être actives.
 * @returns {void}
 */
function updateOptionState(container, enabled) {
  container.classList.toggle("is-disabled", !enabled);
  for (const checkbox of container.querySelectorAll("input")) {
    checkbox.disabled = !enabled;
  }
}

/**
 * Reconstruit la liste des contraintes.
 * Le choix "SI" limite automatiquement les niveaux proposés.
 *
 * @returns {void}
 */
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
    const classroomSelect = node.querySelector(".constraint-classroom");
    const patternSelect = node.querySelector(".constraint-pattern");
    const levelField = node.querySelector(".constraint-level-field");
    const levelSelect = node.querySelector(".constraint-level");
    const minInput = node.querySelector(".constraint-min");
    const maxInput = node.querySelector(".constraint-max");
    const removeButton = node.querySelector(".remove-constraint");

    for (const classroom of state.classrooms) {
      const option = document.createElement("option");
      option.value = classroom.id;
      option.textContent = classroom.name || "Classe";
      classroomSelect.appendChild(option);
    }

    classroomSelect.value = constraint.classroomId;
    patternSelect.value = constraint.pattern;
    updateConstraintLevelOptions(constraint, levelSelect, levelField);
    minInput.value = constraint.min;
    maxInput.value = constraint.max ?? "";

    classroomSelect.addEventListener("change", () => {
      constraint.classroomId = classroomSelect.value;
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

/**
 * Déduit les niveaux concernés par une configuration de contrainte.
 *
 * @param {string} pattern Configuration sélectionnée : ANY, PS, PS-MS, etc.
 * @returns {string[]} Niveaux disponibles pour cette configuration.
 */
function getLevelsForConstraintPattern(pattern) {
  if (pattern === "ANY") {
    return [...LEVELS];
  }
  return pattern.split("-").filter((level) => LEVELS.includes(level));
}

/**
 * Met à jour la liste des niveaux d'une contrainte.
 * Si la configuration ne contient qu'un niveau, le champ devient inutile et disparaît.
 *
 * @param {Constraint} constraint Contrainte en cours d'édition.
 * @param {HTMLSelectElement} levelSelect Liste déroulante des niveaux.
 * @param {HTMLElement} levelField Champ complet à afficher ou masquer.
 * @returns {void}
 */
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

/**
 * Convertit une saisie utilisateur en entier positif.
 *
 * @param {string|number} value Valeur lue depuis un champ.
 * @param {number} fallback Valeur utilisée si la saisie est invalide.
 * @returns {number} Entier positif ou valeur de secours.
 */
function numberValue(value, fallback) {
  const number = Number.parseInt(value, 10);
  return Number.isFinite(number) ? Math.max(0, number) : fallback;
}

/**
 * Rassemble les données nécessaires au solveur.
 *
 * @returns {Object} Données métier à calculer.
 */
function collectPayload() {
  return {
    classrooms: state.classrooms,
    levels: state.levels,
    multiMinimums: state.multiMinimums,
    balance: state.balance,
    constraints: state.constraints,
    limit: state.resultLimit,
  };
}

/**
 * Lance le calcul en local, sans appel réseau ni serveur.
 * Le calcul passe par un Web Worker quand le navigateur le permet.
 *
 * @param {{shouldScroll?: boolean}} [options] Options d'affichage après calcul.
 * @returns {Promise<void>}
 */
async function solve(options = {}) {
  const shouldScroll = options.shouldScroll !== false;
  const solveToken = currentSolveToken + 1;
  currentSolveToken = solveToken;

  setMessage("", "");
  comparisonArea.replaceChildren();
  selectedSolutionIndexes = new Set();
  renderSearchStatus();
  setSolvingState(true);
  if (shouldScroll) {
    scrollToResults();
  }
  saveNow();

  try {
    await waitForPaint();
    const data = await runSolve(collectPayload(), solveToken);
    if (solveToken !== currentSolveToken) return;
    updateSearchProgress(100, "Recherche terminée.");
    await waitForPaint();
    renderResults(data);
  } catch (error) {
    if (solveToken !== currentSolveToken) return;
    lastSolutions = [];
    resultsArea.innerHTML = "";
    setMessage(error.message, "is-danger");
  } finally {
    if (solveToken === currentSolveToken) {
      setSolvingState(false);
    }
  }
}

/**
 * Affiche l'indicateur de recherche en cours.
 *
 * @returns {void}
 */
function renderSearchStatus() {
  resultsArea.innerHTML = `
    <div class="search-status" role="status" aria-live="polite">
      <span class="search-spinner" aria-hidden="true"></span>
      <span id="searchProgressLabel">Recherche en cours...</span>
      <span id="searchProgressText" class="search-progress-text">0%</span>
      <div class="search-progress" aria-hidden="true">
        <div id="searchProgressBar" class="search-progress-bar" style="width: 0%"></div>
      </div>
    </div>
  `;
}

/**
 * Met à jour la barre de progression de la recherche.
 *
 * @param {number} percent Pourcentage d'avancement à afficher.
 * @param {string} [label] Libellé optionnel de l'étape en cours.
 * @returns {void}
 */
function updateSearchProgress(percent, label) {
  const normalizedPercent = Math.max(0, Math.min(100, Math.round(percent)));
  const progressLabel = document.querySelector("#searchProgressLabel");
  const progressText = document.querySelector("#searchProgressText");
  const progressBar = document.querySelector("#searchProgressBar");

  if (progressLabel && label) {
    progressLabel.textContent = label;
  }

  if (progressText) {
    progressText.textContent = `${normalizedPercent}%`;
  }

  if (progressBar) {
    progressBar.style.width = `${normalizedPercent}%`;
  }
}

/**
 * Active ou désactive les contrôles pendant la recherche.
 *
 * @param {boolean} isSolving Indique si une recherche est en cours.
 * @returns {void}
 */
function setSolvingState(isSolving) {
  solveButton.disabled = isSolving;
  solveButton.textContent = isSolving ? "Recherche..." : "Calculer";
}

/**
 * Laisse au navigateur le temps d'afficher l'indicateur avant le calcul.
 *
 * @returns {Promise<void>} Promesse résolue après une frame.
 */
function waitForPaint() {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

/**
 * Exécute le solveur dans un Web Worker si possible.
 * En cas d'indisponibilité, le calcul reste possible sur le fil principal.
 *
 * @param {Object} payload Données à calculer.
 * @param {number} token Identifiant du calcul demandé.
 * @returns {Promise<Object>} Résultat du solveur.
 */
async function runSolve(payload, token) {
  const worker = getSolverWorker();
  if (!worker) {
    return solveDistribution(payload, true, (progress) => updateSearchProgress(progress.percent, progress.label));
  }

  try {
    return await runSolveInWorker(worker, payload, token);
  } catch {
    resetSolverWorker();
    return solveDistribution(payload, true, (progress) => updateSearchProgress(progress.percent, progress.label));
  }
}

/**
 * Envoie une demande de calcul au worker.
 *
 * @param {Worker} worker Worker actif.
 * @param {Object} payload Données à calculer.
 * @param {number} token Identifiant du calcul demandé.
 * @returns {Promise<Object>} Résultat du solveur.
 */
function runSolveInWorker(worker, payload, token) {
  return new Promise((resolve, reject) => {
    function cleanup() {
      worker.removeEventListener("message", handleMessage);
      worker.removeEventListener("error", handleError);
    }

    function handleMessage(event) {
      if (!event.data || event.data.token !== token) return;

      if (event.data.progress) {
        updateSearchProgress(event.data.progress.percent, event.data.progress.label);
        return;
      }

      cleanup();

      if (event.data.error) {
        reject(new Error(event.data.error));
        return;
      }

      updateSearchProgress(100, "Recherche terminée.");
      resolve(event.data.result);
    }

    function handleError(event) {
      cleanup();
      reject(new Error(event.message || "Erreur pendant la recherche."));
    }

    worker.addEventListener("message", handleMessage);
    worker.addEventListener("error", handleError);
    worker.postMessage({ type: "solve", token, payload });
  });
}

/**
 * Crée ou réutilise le worker de calcul.
 *
 * @returns {Worker|null} Worker prêt, ou null si le navigateur ne le permet pas.
 */
function getSolverWorker() {
  if (solverWorker) return solverWorker;
  if (!window.Worker || !window.Blob || !window.URL) return null;

  try {
    const blob = new Blob([buildSolverWorkerSource()], { type: "text/javascript" });
    const url = URL.createObjectURL(blob);
    solverWorker = new Worker(url);
    URL.revokeObjectURL(url);
    return solverWorker;
  } catch {
    return null;
  }
}

/**
 * Arrête le worker courant après une erreur.
 *
 * @returns {void}
 */
function resetSolverWorker() {
  if (solverWorker) {
    solverWorker.terminate();
    solverWorker = null;
  }
}

/**
 * Construit le code exécuté dans le Web Worker.
 *
 * @returns {string} Source JavaScript autonome du worker.
 */
function buildSolverWorkerSource() {
  const functions = [
    numberValue,
    normalizeBalance,
    toInt,
    patternKey,
    normalizeSolverInput,
    getConstraintMap,
    buildClassroomOptions,
    getBounds,
    enumerateCounts,
    canStillFill,
    scoreSolution,
    getClassroomSpread,
    matchesBalanceCriterion,
    getCountsTotal,
    formatSolution,
    validateSolverInput,
    makeSolverInput,
    cloneDiagnosticInput,
    addDiagnostic,
    getPatternMask,
    getPatternPreferenceCost,
    getPatternDemandBonus,
    getSuggestionOptions,
    getFallbackSuggestionOptions,
    getPatternSetKey,
    addSuggestionState,
    suggestPatternSets,
    suggestPatternSet,
    countMaskBits,
    buildPatternSuggestions,
    hasSolutionWhenRelaxed,
    diagnoseNoSolution,
    solveDistribution,
  ].map((item) => item.toString()).join("\n\n");

  return `
    const LEVELS = ${JSON.stringify(LEVELS)};
    const MULTI_PATTERNS = ${JSON.stringify(MULTI_PATTERNS)};
    const MULTI_OPTIONS = ${JSON.stringify(MULTI_OPTIONS)};
    const CONSTRAINT_PATTERNS = ${JSON.stringify(CONSTRAINT_PATTERNS)};
    const SEARCH_LIMIT = ${SEARCH_LIMIT};

    ${functions}

    self.addEventListener("message", (event) => {
      if (!event.data || event.data.type !== "solve") return;

      try {
        const result = solveDistribution(event.data.payload, true, (progress) => {
          self.postMessage({ token: event.data.token, progress });
        });
        self.postMessage({ token: event.data.token, result });
      } catch (error) {
        self.postMessage({
          token: event.data.token,
          error: error && error.message ? error.message : String(error),
        });
      }
    });
  `;
}

/**
 * Descend vers la zone de résultats après un calcul.
 *
 * @returns {void}
 */
function scrollToResults() {
  const target = resultsArea.closest(".content-panel") || resultsArea;
  requestAnimationFrame(() => {
    target.scrollIntoView({ behavior: "smooth", block: "start" });
  });
}

/**
 * Affiche les résultats renvoyés par le solveur.
 *
 * @param {Object} data Résultat brut du solveur.
 * @returns {void}
 */
function renderResults(data) {
  resultsArea.replaceChildren();
  lastSolutions = data.solutions || [];

  if (data.errors && data.errors.length > 0) {
    setMessage(data.errors.join(" "), "is-warning");
    resultsArea.innerHTML = "<p class=\"empty-state\">Aucun résultat.</p>";
    renderPatternSuggestions(data.patternSuggestions || []);
    return;
  }

  if (!data.solutions || data.solutions.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty-state";
    empty.textContent = data.truncated
      ? "Aucune répartition compatible trouvée dans la recherche effectuée."
      : "Aucune répartition compatible.";
    resultsArea.appendChild(empty);
    renderDiagnostics(data.diagnostics || []);
    renderPatternSuggestions(data.patternSuggestions || []);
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

/**
 * Affiche les pistes expliquant pourquoi aucune solution n'a été trouvée.
 *
 * @param {Array<{title: string, detail: string}>} diagnostics Pistes de blocage.
 * @returns {void}
 */
function renderDiagnostics(diagnostics) {
  const panel = document.createElement("article");
  panel.className = "diagnostics-panel";

  const title = document.createElement("h3");
  title.className = "title is-6";
  title.textContent = "Pistes à vérifier";
  panel.appendChild(title);

  const list = document.createElement("ul");
  list.className = "diagnostics-list";

  if (diagnostics.length === 0) {
    const item = document.createElement("li");
    item.textContent = "Aucun critère isolé ne semble suffire à expliquer le blocage. Il faut probablement assouplir plusieurs réglages ensemble.";
    list.appendChild(item);
  }

  for (const diagnostic of diagnostics) {
    const item = document.createElement("li");
    item.innerHTML = `<strong>${escapeHtml(diagnostic.title)}</strong> : ${escapeHtml(diagnostic.detail)}`;
    list.appendChild(item);
  }

  panel.appendChild(list);
  resultsArea.appendChild(panel);
}

/**
 * Affiche deux propositions de structures de classes sans utiliser les noms des classes.
 *
 * @param {Array<{title: string, patternSets: string[][][]}>} suggestions Structures proposées.
 * @returns {void}
 */
function renderPatternSuggestions(suggestions) {
  if (suggestions.length === 0) return;

  const panel = document.createElement("article");
  panel.className = "suggestions-panel";

  const title = document.createElement("h3");
  title.className = "title is-6";
  title.textContent = "Répartitions de classes à essayer";
  panel.appendChild(title);

  for (const suggestion of suggestions) {
    const block = document.createElement("div");
    block.className = "suggestion-block";

    const subtitle = document.createElement("div");
    subtitle.className = "suggestion-title";
    subtitle.textContent = suggestion.title;
    block.appendChild(subtitle);

    suggestion.patternSets.forEach((patternSet, index) => {
      const setTitle = document.createElement("div");
      setTitle.className = "suggestion-set-title";
      setTitle.textContent = `Proposition ${index + 1}`;
      block.appendChild(setTitle);

      const list = document.createElement("ol");
      list.className = "suggestion-list";
      for (const pattern of patternSet) {
        const item = document.createElement("li");
        item.textContent = pattern.join(" / ");
        list.appendChild(item);
      }

      block.appendChild(list);
    });

    panel.appendChild(block);
  }

  resultsArea.appendChild(panel);
}

/**
 * Regroupe les variantes qui ont la même structure de niveaux par classe.
 * Deux variantes sont dans le même groupe si les classes ont les mêmes niveaux.
 *
 * @param {Array} solutions Variantes calculées par le solveur.
 * @returns {Array} Groupes de variantes.
 */
function groupSolutionsByLevels(solutions) {
  const groupsByKey = new Map();

  solutions.forEach((solution, index) => {
    const key = solution.classrooms.map((classroom) => classroom.pattern.join("-")).join("|");

    if (!groupsByKey.has(key)) {
      groupsByKey.set(key, {
        key,
        firstIndex: index,
        classroomPatterns: solution.classrooms.map((classroom) => ({
          name: classroom.name,
          maxStudents: classroom.maxStudents,
          pattern: classroom.pattern,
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

/**
 * Crée le bloc repliable d'un groupe de résultats.
 *
 * @param {Object} group Groupe produit par groupSolutionsByLevels.
 * @param {number} groupIndex Position du groupe dans l'affichage.
 * @returns {HTMLDetailsElement} Elément HTML prêt à être inséré.
 */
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
  for (const classroom of group.classroomPatterns) {
    const item = document.createElement("span");
    item.className = "pattern-pill";
    item.textContent = `${classroom.name}: ${classroom.pattern.join(" / ")}`;
    patternList.appendChild(item);
  }
  summary.appendChild(patternList);
  details.appendChild(summary);

  details.appendChild(renderPatternTable(group.classroomPatterns));

  const variants = document.createElement("div");
  variants.className = "variant-list";
  for (const variant of group.variants) {
    variants.appendChild(renderSolution(variant.solution, variant.index, true));
  }
  details.appendChild(variants);

  return details;
}

/**
 * Crée le tableau synthétique affiché avant les variantes d'un groupe.
 *
 * @param {Array} classroomPatterns Structure de niveaux de chaque classe.
 * @returns {HTMLDivElement} Tableau enveloppé dans une zone responsive.
 */
function renderPatternTable(classroomPatterns) {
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
  for (const classroom of classroomPatterns) {
    const row = document.createElement("tr");
    row.innerHTML = `
      <td>${escapeHtml(classroom.name)}</td>
      <td>${classroom.pattern.join(" / ")}</td>
      <td>${classroom.maxStudents}</td>
    `;
    tbody.appendChild(row);
  }

  return wrap;
}

/**
 * Crée le détail d'une variante de répartition.
 *
 * @param {Object} solution Solution calculée.
 * @param {number} index Rang global de la solution.
 * @param {boolean} [isVariant=false] Indique si la solution est affichée dans un groupe repliable.
 * @returns {HTMLElement} Article HTML de la solution.
 */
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
  for (const classroom of solution.classrooms) {
    const row = document.createElement("tr");
    row.innerHTML = `
      <td>${escapeHtml(classroom.name)}</td>
      <td>${classroom.total} / ${classroom.maxStudents}</td>
      <td>${classroom.levels.PS}</td>
      <td>${classroom.levels.MS}</td>
      <td>${classroom.levels.GS}</td>
      <td>${classroom.pattern.join(" / ")}</td>
    `;
    tbody.appendChild(row);
  }

  article.appendChild(wrap);
  return article;
}

/**
 * Affiche un tableau comparatif si au moins deux variantes sont cochées.
 *
 * @returns {void}
 */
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
  addComparisonRow(tbody, "Niveau unique", selected.map((item) => `${item.metrics.singleLevelClassrooms} classe(s)`));
  addComparisonRow(tbody, "Multi-niveau", selected.map((item) => `${item.metrics.multiLevelClassrooms} classe(s)`));

  const classroomCount = Math.max(...selected.map((item) => item.solution.classrooms.length));
  for (let classroomIndex = 0; classroomIndex < classroomCount; classroomIndex += 1) {
    addComparisonRow(tbody, `Classe ${classroomIndex + 1}`, selected.map((item) => {
      const classroom = item.solution.classrooms[classroomIndex];
      if (!classroom) return "";
      return `${classroom.total}/${classroom.maxStudents} - PS ${classroom.levels.PS}, MS ${classroom.levels.MS}, GS ${classroom.levels.GS} (${classroom.pattern.join("/")})`;
    }));
  }

  table.appendChild(tbody);
  wrap.appendChild(table);
  panel.appendChild(wrap);
  comparisonArea.appendChild(panel);
}

/**
 * Calcule quelques critères simples pour comparer des répartitions.
 *
 * @param {Object} solution Solution calculée.
 * @returns {Object} Indicateurs de comparaison.
 */
function getSolutionMetrics(solution) {
  return {
    spread: getClassroomSpread(solution.classrooms),
    singleLevelClassrooms: solution.classrooms.filter((classroom) => classroom.pattern.length === 1).length,
    multiLevelClassrooms: solution.classrooms.filter((classroom) => classroom.pattern.length > 1).length,
  };
}

/**
 * Ajoute une ligne au tableau de comparaison.
 *
 * @param {HTMLTableSectionElement} tbody Corps du tableau.
 * @param {string} label Nom du critère comparé.
 * @param {string[]} values Valeurs affichées pour chaque solution.
 * @returns {void}
 */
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

/**
 * Affiche ou efface le message principal.
 *
 * @param {string} text Message à afficher.
 * @param {string} type Classe Bulma locale : is-warning, is-danger, etc.
 * @returns {void}
 */
function setMessage(text, type) {
  messageArea.innerHTML = "";
  if (!text) return;

  const message = document.createElement("div");
  message.className = `notification ${type}`;
  message.textContent = text;
  messageArea.appendChild(message);
}

/**
 * Echappe une valeur avant de l'insérer dans du HTML construit en chaîne.
 *
 * @param {*} value Valeur à afficher.
 * @returns {string} Texte sécurisé pour innerHTML.
 */
function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&#039;");
}

/**
 * Convertit une valeur en entier positif.
 * Utilisé côté solveur, où les données peuvent venir d'une sauvegarde ancienne.
 *
 * @param {*} value Valeur à convertir.
 * @param {number} [fallback=0] Valeur utilisée si la conversion échoue.
 * @returns {number} Entier positif.
 */
function toInt(value, fallback = 0) {
  const number = Number.parseInt(value, 10);
  return Number.isFinite(number) ? Math.max(0, number) : fallback;
}

/**
 * Crée une clé stable pour une liste de niveaux.
 *
 * @param {string[]} levels Niveaux d'une configuration.
 * @returns {string} Clé du type "PS-MS".
 */
function patternKey(levels) {
  return levels.join("-");
}

/**
 * Prépare les données avant le calcul.
 * Les clés historiques "classes" et "classId" restent acceptées pour compatibilité.
 *
 * @param {Object} input Données collectées depuis l'état courant.
 * @returns {Object} Données normalisées pour le solveur.
 */
function normalizeSolverInput(input) {
  const classrooms = Array.isArray(input.classrooms)
    ? input.classrooms
    : Array.isArray(input.classes) ? input.classes : [];
  const normalizedClassrooms = classrooms.map((item, index) => {
    const allowedSingle = Array.isArray(item.allowedSingle) ? item.allowedSingle : LEVELS;
    const allowedMulti = Array.isArray(item.allowedMulti) ? item.allowedMulti : Object.keys(MULTI_PATTERNS);
    return {
      id: String(item.id || `classroom-${index + 1}`),
      name: String(item.name || `Classe ${index + 1}`).trim() || `Classe ${index + 1}`,
      maxStudents: toInt(item.maxStudents, 30),
      allowSingle: Boolean(item.allowSingle),
      allowMulti: Boolean(item.allowMulti),
      allowedSingle: allowedSingle.filter((level) => LEVELS.includes(level)),
      allowedMulti,
    };
  });

  const totals = {};
  for (const level of LEVELS) {
    totals[level] = toInt(input.levels && input.levels[level], 0);
  }

  const multiMinimums = {};
  for (const level of LEVELS) {
    multiMinimums[level] = toInt(input.multiMinimums && input.multiMinimums[level], 0);
  }

  const constraints = Array.isArray(input.constraints) ? input.constraints : [];
  const normalizedConstraints = constraints
    .map((item) => ({
      classroomId: String(item.classroomId || item.classId || ""),
      pattern: CONSTRAINT_PATTERNS.includes(item.pattern) ? item.pattern : "ANY",
      level: String(item.level || ""),
      min: toInt(item.min, 0),
      max: item.max === "" || item.max == null ? null : toInt(item.max, 0),
    }))
    .filter((item) => item.classroomId && LEVELS.includes(item.level));

  return {
    classrooms: normalizedClassrooms,
    totals,
    multiMinimums,
    balance: normalizeBalance(input.balance),
    constraints: normalizedConstraints,
    limit: Math.max(1, Math.min(toInt(input.limit, 100), 500)),
  };
}

/**
 * Regroupe les contraintes par classe et par niveau.
 * Cette structure accélère les contrôles pendant l'énumération.
 *
 * @param {Constraint[]} constraints Contraintes normalisées.
 * @returns {Map<string, Constraint[]>} Map indexée par "classroomId:niveau".
 */
function getConstraintMap(constraints) {
  const map = new Map();
  for (const constraint of constraints) {
    const key = `${constraint.classroomId}:${constraint.level}`;
    if (!map.has(key)) {
      map.set(key, []);
    }
    map.get(key).push(constraint);
  }
  return map;
}

/**
 * Liste les structures possibles pour une classe : PS seul, MS seul, PS / MS, etc.
 *
 * @param {Classroom} classroom Classe à analyser.
 * @returns {string[][]} Liste des configurations de niveaux autorisées.
 */
function buildClassroomOptions(classroom) {
  const options = [];

  if (classroom.allowSingle) {
    for (const level of classroom.allowedSingle) {
      options.push([level]);
    }
  }

  if (classroom.allowMulti) {
    for (const key of classroom.allowedMulti) {
      if (MULTI_PATTERNS[key]) {
        options.push(MULTI_PATTERNS[key]);
      }
    }
  }

  const seen = new Set();
  return options.filter((levels) => {
    const key = patternKey(levels);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Calcule les bornes min/max applicables pour chaque niveau de la classe en cours.
 * Les bornes combinent minimums généraux, contraintes spécifiques et élèves restants.
 *
 * @param {Classroom} classroom Classe en cours de calcul.
 * @param {string[]} levels Niveaux présents dans la configuration testée.
 * @param {Object.<string, number>} remaining Effectifs restant à répartir.
 * @param {Map<string, Constraint[]>} constraintMap Contraintes indexées.
 * @param {Object.<string, number>} multiMinimums Minimums généraux en multi-niveau.
 * @returns {Array<{level: string, min: number, max: number}>} Bornes par niveau.
 */
function getBounds(classroom, levels, remaining, constraintMap, multiMinimums) {
  const currentPattern = patternKey(levels);
  const isMultiLevel = levels.length > 1;

  return levels.map((level) => {
    const constraints = constraintMap.get(`${classroom.id}:${level}`) || [];
    let min = 1;
    let max = remaining[level];

    if (isMultiLevel) {
      min = Math.max(min, multiMinimums[level] || 0);
    }

    for (const constraint of constraints) {
      if (constraint.pattern !== "ANY" && constraint.pattern !== currentPattern) {
        continue;
      }

      min = Math.max(min, constraint.min);
      if (constraint.max !== null) {
        max = Math.min(max, constraint.max);
      }
    }

    return { level, min, max };
  });
}

/**
 * Enumère les effectifs possibles d'une classe pour une structure donnée.
 * Chaque combinaison valide est transmise à onCounts.
 *
 * @param {Classroom} classroom Classe en cours.
 * @param {string[]} levels Configuration de niveaux testée.
 * @param {Object.<string, number>} remaining Effectifs restant à répartir.
 * @param {Map<string, Constraint[]>} constraintMap Contraintes indexées.
 * @param {Object.<string, number>} multiMinimums Minimums généraux en multi-niveau.
 * @param {function(Object.<string, number>): void} onCounts Fonction appelée avec une répartition possible.
 * @param {number|null} [preferredTotal=null] Total à privilégier pour trouver plus vite les répartitions équilibrées.
 * @returns {void}
 */
function enumerateCounts(classroom, levels, remaining, constraintMap, multiMinimums, onCounts, preferredTotal = null) {
  const bounds = getBounds(classroom, levels, remaining, constraintMap, multiMinimums);
  if (bounds.some((bound) => bound.min > bound.max)) return;

  const counts = { PS: 0, MS: 0, GS: 0 };
  const candidates = [];
  const shouldSortCandidates = Number.isFinite(preferredTotal);

  /**
   * Calcule la somme des minimums encore obligatoires après une position donnée.
   *
   * @param {number} position Index de départ dans la liste des bornes.
   * @returns {number} Nombre minimal d'élèves encore à placer.
   */
  function minNeededAfter(position) {
    return bounds.slice(position).reduce((sum, bound) => sum + bound.min, 0);
  }

  /**
   * Parcourt récursivement les valeurs possibles niveau par niveau.
   *
   * @param {number} position Position du niveau en cours dans bounds.
   * @param {number} used Nombre d'élèves déjà placés dans la classe.
   * @returns {void}
   */
  function walk(position, used) {
    if (position === bounds.length) {
      if (used <= classroom.maxStudents) {
        const candidate = { ...counts };
        if (shouldSortCandidates) {
          candidates.push(candidate);
        } else {
          onCounts(candidate);
        }
      }
      return;
    }

    const bound = bounds[position];
    const maxForCapacity = classroom.maxStudents - used - minNeededAfter(position + 1);
    const max = Math.min(bound.max, maxForCapacity);

    for (let value = bound.min; value <= max; value += 1) {
      counts[bound.level] = value;
      walk(position + 1, used + value);
      counts[bound.level] = 0;
    }
  }

  walk(0, 0);

  if (shouldSortCandidates) {
    candidates.sort((left, right) => {
      const leftGap = Math.abs(getCountsTotal(left) - preferredTotal);
      const rightGap = Math.abs(getCountsTotal(right) - preferredTotal);
      if (leftGap !== rightGap) return leftGap - rightGap;
      return getCountsTotal(right) - getCountsTotal(left);
    });

    for (const candidate of candidates) {
      onCounts(candidate);
    }
  }
}

/**
 * Elimine rapidement les branches qui ne pourront plus répartir tous les élèves restants.
 *
 * @param {string[][][]} classroomOptions Configurations restantes par classe.
 * @param {Classroom[]} classrooms Classes normalisées.
 * @param {number} startIndex Première classe encore à remplir.
 * @param {Object.<string, number>} remaining Effectifs restant à répartir.
 * @returns {boolean} true si la branche peut encore aboutir.
 */
function canStillFill(classroomOptions, classrooms, startIndex, remaining) {
  const futureCapacity = classrooms.slice(startIndex).reduce((sum, item) => sum + item.maxStudents, 0);
  const remainingTotal = LEVELS.reduce((sum, level) => sum + remaining[level], 0);
  if (remainingTotal > futureCapacity) return false;

  for (const level of LEVELS) {
    if (remaining[level] === 0) continue;

    let capacityForLevel = 0;
    for (let index = startIndex; index < classrooms.length; index += 1) {
      if (classroomOptions[index].some((option) => option.includes(level))) {
        capacityForLevel += classrooms[index].maxStudents;
      }
    }

    if (capacityForLevel < remaining[level]) {
      return false;
    }
  }

  return true;
}

/**
 * Calcule un score interne uniquement utilisé pour ordonner les variantes.
 * Le score n'est pas affiché dans l'interface.
 *
 * @param {Array} assignments Classes formatées avec leurs effectifs.
 * @param {number} totalStudents Nombre total d'élèves.
 * @returns {number} Score de tri, plus petit si les totaux sont plus équilibrés.
 */
function scoreSolution(assignments, totalStudents) {
  const target = totalStudents / assignments.length;
  const spread = assignments.reduce((sum, item) => sum + Math.abs(item.total - target), 0);
  const overloaded = assignments.reduce((sum, item) => sum + Math.max(0, item.total - item.maxStudents), 0);
  return Number((spread + overloaded * 1000).toFixed(2));
}

/**
 * Calcule l'écart entre la classe la moins chargée et la plus chargée.
 *
 * @param {Array<{total: number}>} classrooms Classes avec leurs totaux d'élèves.
 * @returns {number} Ecart d'effectif entre extrêmes.
 */
function getClassroomSpread(classrooms) {
  const totals = classrooms.map((classroom) => classroom.total);
  return Math.max(...totals) - Math.min(...totals);
}

/**
 * Vérifie si une solution respecte le critère d'équilibre.
 *
 * @param {Array<{total: number}>} classrooms Classes avec leurs totaux d'élèves.
 * @param {{enabled: boolean, tolerance: number}} balance Critère d'équilibre.
 * @returns {boolean} true si la solution est acceptée.
 */
function matchesBalanceCriterion(classrooms, balance) {
  return !balance.enabled || getClassroomSpread(classrooms) <= balance.tolerance;
}

/**
 * Calcule le total d'une proposition d'effectifs PS/MS/GS.
 *
 * @param {Object.<string, number>} counts Effectifs proposés pour une classe.
 * @returns {number} Total de la classe.
 */
function getCountsTotal(counts) {
  return LEVELS.reduce((sum, level) => sum + counts[level], 0);
}

/**
 * Transforme les affectations récursives en solution affichable.
 *
 * @param {Classroom[]} classrooms Classes normalisées.
 * @param {Array} assignments Affectations calculées pendant la recherche.
 * @param {number} totalStudents Nombre total d'élèves.
 * @returns {Object} Solution complète.
 */
function formatSolution(classrooms, assignments, totalStudents) {
  const formattedClassrooms = assignments.map((assignment, index) => ({
    name: classrooms[index].name,
    maxStudents: classrooms[index].maxStudents,
    total: LEVELS.reduce((sum, level) => sum + assignment.counts[level], 0),
    levels: { ...assignment.counts },
    pattern: assignment.pattern,
  }));

  return {
    score: scoreSolution(formattedClassrooms, totalStudents),
    totalStudents,
    classrooms: formattedClassrooms,
  };
}

/**
 * Vérifie les erreurs bloquantes avant de lancer le solveur.
 *
 * @param {Classroom[]} classrooms Classes normalisées.
 * @param {Object.<string, number>} totals Effectifs totaux par niveau.
 * @returns {string[]} Liste des erreurs à afficher.
 */
function validateSolverInput(classrooms, totals) {
  const errors = [];
  const totalStudents = LEVELS.reduce((sum, level) => sum + totals[level], 0);
  const totalCapacity = classrooms.reduce((sum, item) => sum + item.maxStudents, 0);

  if (classrooms.length === 0) errors.push("Ajoutez au moins une classe.");
  if (totalStudents === 0) errors.push("Ajoutez au moins un élève.");
  if (totalStudents > totalCapacity) errors.push("Le nombre d'élèves dépasse la capacité totale des classes.");

  for (const classroom of classrooms) {
    if (!classroom.allowSingle && !classroom.allowMulti) {
      errors.push(`${classroom.name} n'accepte aucun type de niveau.`);
    }
    if (classroom.maxStudents === 0) {
      errors.push(`${classroom.name} a une capacité maximale de 0.`);
    }
  }

  return errors;
}

/**
 * Construit un objet d'entrée normalisé réutilisable pour les diagnostics.
 *
 * @param {Classroom[]} classrooms Classes normalisées.
 * @param {Object.<string, number>} totals Effectifs totaux par niveau.
 * @param {Object.<string, number>} multiMinimums Minimums généraux.
 * @param {{enabled: boolean, tolerance: number}} balance Critère d'équilibre.
 * @param {Constraint[]} constraints Contraintes normalisées.
 * @param {number} [limit=1] Nombre de solutions recherchées.
 * @returns {Object} Entrée prête pour solveDistribution.
 */
function makeSolverInput(classrooms, totals, multiMinimums, balance, constraints, limit = 1) {
  return {
    classrooms,
    levels: totals,
    multiMinimums,
    balance,
    constraints,
    limit,
  };
}

/**
 * Copie des données simples pour tester un assouplissement sans modifier l'état réel.
 *
 * @param {Object} input Entrée de solveur.
 * @returns {Object} Copie indépendante.
 */
function cloneDiagnosticInput(input) {
  return JSON.parse(JSON.stringify(input));
}

/**
 * Ajoute une piste de diagnostic sans doublon.
 *
 * @param {Array<{title: string, detail: string}>} diagnostics Liste en cours.
 * @param {string} title Critère suspect.
 * @param {string} detail Explication courte.
 * @returns {void}
 */
function addDiagnostic(diagnostics, title, detail) {
  if (diagnostics.some((item) => item.title === title && item.detail === detail)) {
    return;
  }
  diagnostics.push({ title, detail });
}

/**
 * Convertit une configuration de niveaux en masque binaire.
 *
 * @param {string[]} pattern Configuration de niveaux.
 * @param {string[]} requiredLevels Niveaux qui doivent apparaître.
 * @returns {number} Masque de couverture.
 */
function getPatternMask(pattern, requiredLevels) {
  return pattern.reduce((mask, level) => {
    const index = requiredLevels.indexOf(level);
    return index === -1 ? mask : mask | (1 << index);
  }, 0);
}

/**
 * Donne un coût à une configuration selon la préférence demandée.
 *
 * @param {string[]} pattern Configuration de niveaux.
 * @param {"single"|"double"} preference Type de structure à favoriser.
 * @returns {number} Coût de préférence, plus petit si la configuration est souhaitée.
 */
function getPatternPreferenceCost(pattern, preference) {
  if (preference === "single") {
    if (pattern.length === 1) return 0;
    if (pattern.length === 2) return 20;
    return 40;
  }

  if (pattern.length === 2) return 0;
  if (pattern.length === 1) return 20;
  return 30;
}

/**
 * Favorise légèrement les configurations qui couvrent les niveaux les plus nombreux.
 *
 * @param {string[]} pattern Configuration de niveaux.
 * @param {Object.<string, number>} totals Effectifs totaux par niveau.
 * @returns {number} Petit bonus de tri, exprimé en coût négatif.
 */
function getPatternDemandBonus(pattern, totals) {
  const coveredStudents = pattern.reduce((sum, level) => sum + (totals[level] || 0), 0);
  return -coveredStudents / 1000;
}

/**
 * Prépare les configurations utilisables pour une classe dans une proposition.
 *
 * @param {Classroom} classroom Classe configurée.
 * @param {string[]} requiredLevels Niveaux avec des élèves à répartir.
 * @param {"single"|"double"} preference Type de structure à favoriser.
 * @param {Object.<string, number>} totals Effectifs totaux par niveau.
 * @returns {Array<{pattern: string[], cost: number}>} Configurations candidates triées.
 */
function getSuggestionOptions(classroom, requiredLevels, preference, totals) {
  const options = buildClassroomOptions(classroom)
    .filter((pattern) => pattern.some((level) => requiredLevels.includes(level)));

  const usefulOptions = options.some((pattern) => pattern.every((level) => requiredLevels.includes(level)))
    ? options.filter((pattern) => pattern.every((level) => requiredLevels.includes(level)))
    : options;

  return usefulOptions
    .map((pattern) => ({
      pattern,
      cost: getPatternPreferenceCost(pattern, preference) + pattern.length + getPatternDemandBonus(pattern, totals),
    }))
    .sort((left, right) => left.cost - right.cost || left.pattern.join("-").localeCompare(right.pattern.join("-")));
}

/**
 * Complète les options absentes avec des configurations génériques.
 *
 * @param {string[]} requiredLevels Niveaux avec des élèves à répartir.
 * @param {"single"|"double"} preference Type de structure à favoriser.
 * @param {Object.<string, number>} totals Effectifs totaux par niveau.
 * @returns {Array<{pattern: string[], cost: number}>} Configurations de secours.
 */
function getFallbackSuggestionOptions(requiredLevels, preference, totals) {
  const candidates = [
    ...requiredLevels.map((level) => [level]),
    ...Object.values(MULTI_PATTERNS).filter((pattern) => pattern.every((level) => requiredLevels.includes(level))),
  ];

  return candidates
    .map((pattern) => ({
      pattern,
      cost: getPatternPreferenceCost(pattern, preference) + pattern.length + getPatternDemandBonus(pattern, totals),
    }))
    .sort((left, right) => left.cost - right.cost || left.pattern.join("-").localeCompare(right.pattern.join("-")));
}

/**
 * Crée une clé pour éviter les propositions identiques.
 *
 * @param {string[][]} patterns Liste de configurations.
 * @returns {string} Clé stable.
 */
function getPatternSetKey(patterns) {
  return patterns.map((pattern) => pattern.join("-")).join("|");
}

/**
 * Ajoute une proposition dans une liste en gardant les meilleures seulement.
 *
 * @param {Array<{cost: number, patterns: string[][]}>} states Liste de propositions.
 * @param {{cost: number, patterns: string[][]}} candidate Proposition candidate.
 * @param {number} maxSuggestions Nombre maximum à garder.
 * @returns {void}
 */
function addSuggestionState(states, candidate, maxSuggestions) {
  const candidateKey = getPatternSetKey(candidate.patterns);
  const existingIndex = states.findIndex((stateItem) => getPatternSetKey(stateItem.patterns) === candidateKey);

  if (existingIndex !== -1 && states[existingIndex].cost <= candidate.cost) {
    return;
  }

  if (existingIndex !== -1) {
    states.splice(existingIndex, 1);
  }

  states.push(candidate);
  states.sort((left, right) => left.cost - right.cost || getPatternSetKey(left.patterns).localeCompare(getPatternSetKey(right.patterns)));

  if (states.length > maxSuggestions) {
    states.length = maxSuggestions;
  }
}

/**
 * Cherche plusieurs listes de structures de classes qui couvrent les niveaux prévus.
 *
 * @param {Classroom[]} classrooms Classes configurées.
 * @param {Object.<string, number>} totals Effectifs totaux par niveau.
 * @param {"single"|"double"} preference Type de structure à favoriser.
 * @param {number} [maxSuggestions=4] Nombre maximum de propositions à garder.
 * @returns {string[][][]} Plusieurs listes de configurations, sans noms de classes.
 */
function suggestPatternSets(classrooms, totals, preference, maxSuggestions = 4) {
  const requiredLevels = LEVELS.filter((level) => totals[level] > 0);
  if (classrooms.length === 0 || requiredLevels.length === 0) return [];

  const fullMask = (1 << requiredLevels.length) - 1;
  const fallbackOptions = getFallbackSuggestionOptions(requiredLevels, preference, totals);
  let states = new Map([[0, [{ cost: 0, patterns: [] }]]]);

  for (const classroom of classrooms) {
    const options = getSuggestionOptions(classroom, requiredLevels, preference, totals);
    const candidates = options.length > 0 ? options : fallbackOptions;
    const nextStates = new Map();

    for (const [mask, stateItems] of states.entries()) {
      for (const stateItem of stateItems) {
        for (const candidate of candidates) {
          const nextMask = mask | getPatternMask(candidate.pattern, requiredLevels);
          const nextState = {
            cost: stateItem.cost + candidate.cost,
            patterns: [...stateItem.patterns, candidate.pattern],
          };

          if (!nextStates.has(nextMask)) {
            nextStates.set(nextMask, []);
          }

          addSuggestionState(nextStates.get(nextMask), nextState, maxSuggestions);
        }
      }
    }

    states = nextStates;
  }

  if (states.has(fullMask)) {
    return states.get(fullMask).map((stateItem) => stateItem.patterns);
  }

  const bestPartial = [...states.entries()]
    .sort((left, right) => {
      const leftCoverage = countMaskBits(left[0]);
      const rightCoverage = countMaskBits(right[0]);
      if (leftCoverage !== rightCoverage) return rightCoverage - leftCoverage;
      return left[1][0].cost - right[1][0].cost;
    })[0];

  return bestPartial ? bestPartial[1].map((stateItem) => stateItem.patterns) : [];
}

/**
 * Cherche une liste de structures de classes qui couvre les niveaux prévus.
 *
 * @param {Classroom[]} classrooms Classes configurées.
 * @param {Object.<string, number>} totals Effectifs totaux par niveau.
 * @param {"single"|"double"} preference Type de structure à favoriser.
 * @returns {string[][]} Liste de configurations, sans noms de classes.
 */
function suggestPatternSet(classrooms, totals, preference) {
  return suggestPatternSets(classrooms, totals, preference, 1)[0] || [];
}

/**
 * Compte le nombre de niveaux couverts dans un masque.
 *
 * @param {number} mask Masque de niveaux.
 * @returns {number} Nombre de bits actifs.
 */
function countMaskBits(mask) {
  let count = 0;
  let value = mask;
  while (value > 0) {
    count += value & 1;
    value >>= 1;
  }
  return count;
}

/**
 * Construit les deux propositions demandées quand aucune solution n'est trouvée.
 *
 * @param {Classroom[]} classrooms Classes configurées.
 * @param {Object.<string, number>} totals Effectifs totaux par niveau.
 * @returns {Array<{title: string, patternSets: string[][][]}>} Propositions sans noms de classes.
 */
function buildPatternSuggestions(classrooms, totals) {
  return [
    {
      title: "En favorisant les classes uniques",
      patternSets: suggestPatternSets(classrooms, totals, "single"),
    },
    {
      title: "En favorisant les doubles niveaux",
      patternSets: suggestPatternSets(classrooms, totals, "double"),
    },
  ].filter((suggestion) => suggestion.patternSets.length > 0);
}

/**
 * Indique si un assouplissement précis fait réapparaître au moins une solution.
 *
 * @param {Object} input Entrée de solveur.
 * @param {Function} relax Fonction qui modifie la copie de l'entrée.
 * @returns {boolean} true si l'assouplissement suffit à trouver une solution.
 */
function hasSolutionWhenRelaxed(input, relax) {
  const relaxed = cloneDiagnosticInput(input);
  relaxed.limit = 1;
  relax(relaxed);
  return solveDistribution(relaxed, false).solutions.length > 0;
}

/**
 * Cherche les critères probablement bloquants quand aucune solution n'est trouvée.
 *
 * @param {Object} input Entrée normalisée de solveur.
 * @returns {Array<{title: string, detail: string}>} Pistes classées par utilité probable.
 */
function diagnoseNoSolution(input) {
  const { classrooms, totals, multiMinimums, balance, constraints } = normalizeSolverInput(input);
  const diagnostics = [];
  const totalStudents = LEVELS.reduce((sum, level) => sum + totals[level], 0);
  const constraintMap = getConstraintMap(constraints);
  const classroomOptions = classrooms.map(buildClassroomOptions);

  for (const constraint of constraints) {
    if (constraint.max !== null && constraint.min > constraint.max) {
      addDiagnostic(
        diagnostics,
        "Contrainte min/max contradictoire",
        `une contrainte demande au moins ${constraint.min} ${constraint.level}, mais au maximum ${constraint.max}.`,
      );
    }
  }

  for (const level of LEVELS) {
    const capacityForLevel = classrooms.reduce((sum, classroom, index) => {
      const canUseLevel = classroomOptions[index].some((option) => option.includes(level));
      return canUseLevel ? sum + classroom.maxStudents : sum;
    }, 0);

    if (totals[level] > capacityForLevel) {
      addDiagnostic(
        diagnostics,
        `Capacité insuffisante en ${level}`,
        `${totals[level]} élèves sont prévus, mais les classes autorisées pour ce niveau offrent au maximum ${capacityForLevel} places théoriques.`,
      );
    }
  }

  for (const [index, classroom] of classrooms.entries()) {
    const options = classroomOptions[index];
    if (options.length === 0) {
      addDiagnostic(
        diagnostics,
        "Aucune configuration autorisée",
        `${classroom.name} n'accepte actuellement aucun niveau unique ou multi-niveau.`,
      );
      continue;
    }

    const hasPossibleOption = options.some((levels) => {
      const bounds = getBounds(classroom, levels, totals, constraintMap, multiMinimums);
      return bounds.length > 0
        && bounds.every((bound) => bound.min <= bound.max)
        && bounds.reduce((sum, bound) => sum + bound.min, 0) <= classroom.maxStudents;
    });

    if (!hasPossibleOption) {
      addDiagnostic(
        diagnostics,
        "Options trop contraintes",
        `${classroom.name} a des configurations autorisées, mais les minimums ou contraintes les rendent toutes impossibles.`,
      );
    }
  }

  if (balance.enabled && classrooms.length > 0) {
    const minimumMathematicalSpread = totalStudents % classrooms.length === 0 ? 0 : 1;
    if (balance.tolerance < minimumMathematicalSpread) {
      addDiagnostic(
        diagnostics,
        "Équilibre impossible mathématiquement",
        `avec ${totalStudents} élèves et ${classrooms.length} classes, l'écart ne peut pas être inférieur à ${minimumMathematicalSpread}.`,
      );
    }
  }

  const diagnosticInput = makeSolverInput(classrooms, totals, multiMinimums, balance, constraints, 1);

  if (balance.enabled && hasSolutionWhenRelaxed(diagnosticInput, (relaxed) => {
    relaxed.balance.enabled = false;
  })) {
    addDiagnostic(
      diagnostics,
      "Critère d'équilibre",
      `une solution apparaît quand l'écart maximum de ${balance.tolerance} élève(s) est désactivé.`,
    );
  }

  if (constraints.length > 0 && hasSolutionWhenRelaxed(diagnosticInput, (relaxed) => {
    relaxed.constraints = [];
  })) {
    addDiagnostic(
      diagnostics,
      "Contraintes ajoutées",
      "une solution apparaît quand les contraintes précises sont ignorées.",
    );
  }

  if (LEVELS.some((level) => multiMinimums[level] > 0) && hasSolutionWhenRelaxed(diagnosticInput, (relaxed) => {
    relaxed.multiMinimums = { PS: 0, MS: 0, GS: 0 };
  })) {
    addDiagnostic(
      diagnostics,
      "Minimums en multi-niveau",
      "une solution apparaît quand les minimums généraux des classes multi-niveaux sont supprimés.",
    );
  }

  if (hasSolutionWhenRelaxed(diagnosticInput, (relaxed) => {
    for (const classroom of relaxed.classrooms) {
      classroom.allowSingle = true;
      classroom.allowMulti = true;
      classroom.allowedSingle = [...LEVELS];
      classroom.allowedMulti = [...MULTI_OPTIONS];
    }
  })) {
    addDiagnostic(
      diagnostics,
      "Niveaux autorisés par classe",
      "une solution apparaît quand toutes les classes acceptent tous les niveaux et multi-niveaux.",
    );
  }

  if (hasSolutionWhenRelaxed(diagnosticInput, (relaxed) => {
    for (const classroom of relaxed.classrooms) {
      classroom.maxStudents += 3;
    }
  })) {
    addDiagnostic(
      diagnostics,
      "Capacité maximale des classes",
      "une solution apparaît quand on ajoute temporairement 3 places à chaque classe.",
    );
  }

  return diagnostics.slice(0, 6);
}

/**
 * Cherche les répartitions compatibles avec les données saisies.
 * Le solveur est volontairement exhaustif et simple : il énumère puis élimine.
 *
 * @param {Object} rawInput Données collectées depuis l'interface.
 * @param {boolean} [includeDiagnostics=true] Active l'analyse des blocages si aucune solution n'est trouvée.
 * @param {Function|null} [progressCallback=null] Fonction appelée pendant la recherche.
 * @returns {Object} Erreurs éventuelles, solutions trouvées et nombre de combinaisons testées.
 */
function solveDistribution(rawInput, includeDiagnostics = true, progressCallback = null) {
  const { classrooms, totals, multiMinimums, balance, constraints, limit } = normalizeSolverInput(rawInput);
  const errors = validateSolverInput(classrooms, totals);
  if (errors.length > 0) {
    return { errors, solutions: [], checked: 0, truncated: false, patternSuggestions: buildPatternSuggestions(classrooms, totals) };
  }

  const constraintMap = getConstraintMap(constraints);
  const classroomOptions = classrooms.map(buildClassroomOptions);
  const optionlessClassroom = classroomOptions.findIndex((options) => options.length === 0);
  if (optionlessClassroom !== -1) {
    return {
      errors: [`${classrooms[optionlessClassroom].name} n'a aucune combinaison de niveaux possible.`],
      solutions: [],
      checked: 0,
      truncated: false,
      patternSuggestions: buildPatternSuggestions(classrooms, totals),
    };
  }

  const totalStudents = LEVELS.reduce((sum, level) => sum + totals[level], 0);
  // solutions : variantes compatibles trouvées.
  const solutions = [];
  // checked : nombre de combinaisons testées, pour surveiller le coût de recherche.
  let checked = 0;
  // truncated : indique que la limite de sécurité a été atteinte.
  let truncated = false;
  // lastProgressPercent : dernier pourcentage transmis à l'interface.
  let lastProgressPercent = -1;

  /**
   * Publie l'avancement de recherche par rapport à la limite de sécurité.
   *
   * @param {boolean} [force=false] Force l'envoi même si le pourcentage n'a pas changé.
   * @returns {void}
   */
  function reportProgress(force = false) {
    if (!progressCallback) return;

    const percent = Math.min(99, Math.floor((checked / SEARCH_LIMIT) * 100));
    if (!force && percent === lastProgressPercent) return;

    lastProgressPercent = percent;
    progressCallback({ percent, checked, limit: SEARCH_LIMIT });
  }

  /**
   * Recherche récursive.
   *
   * @param {number} classroomIndex Index de la classe en cours.
   * @param {Object.<string, number>} remaining Effectifs restant à placer.
   * @param {Array} assignments Affectations déjà choisies pour les classes précédentes.
   * @returns {void}
   */
  function search(classroomIndex, remaining, assignments) {
    if (solutions.length >= limit) {
      return;
    }

    if (checked >= SEARCH_LIMIT) {
      truncated = true;
      reportProgress(true);
      return;
    }

    if (classroomIndex === classrooms.length) {
      checked += 1;
      reportProgress();
      if (LEVELS.every((level) => remaining[level] === 0)) {
        const solution = formatSolution(classrooms, assignments, totalStudents);
        if (matchesBalanceCriterion(solution.classrooms, balance)) {
          solutions.push(solution);
        }
      }
      return;
    }

    if (!canStillFill(classroomOptions, classrooms, classroomIndex, remaining)) {
      return;
    }

    const classroom = classrooms[classroomIndex];
    const remainingClassroomCount = classrooms.length - classroomIndex;
    const remainingTotal = LEVELS.reduce((sum, level) => sum + remaining[level], 0);
    const preferredTotal = remainingTotal / remainingClassroomCount;

    for (const pattern of classroomOptions[classroomIndex]) {
      enumerateCounts(classroom, pattern, remaining, constraintMap, multiMinimums, (counts) => {
        checked += 1;
        reportProgress();
        const nextRemaining = {};

        for (const level of LEVELS) {
          nextRemaining[level] = remaining[level] - counts[level];
        }

        if (LEVELS.some((level) => nextRemaining[level] < 0)) {
          return;
        }

        if (!canStillFill(classroomOptions, classrooms, classroomIndex + 1, nextRemaining)) {
          return;
        }

        assignments.push({ pattern, counts });
        search(classroomIndex + 1, nextRemaining, assignments);
        assignments.pop();
      }, preferredTotal);

      if (solutions.length >= limit || checked >= SEARCH_LIMIT) return;
    }
  }

  reportProgress(true);
  search(0, { ...totals }, []);
  solutions.sort((left, right) => left.score - right.score);

  const diagnosticInput = makeSolverInput(classrooms, totals, multiMinimums, balance, constraints, 1);
  if (includeDiagnostics && solutions.length === 0 && progressCallback) {
    progressCallback({ percent: 99, checked, limit: SEARCH_LIMIT, label: "Analyse des blocages..." });
  }
  const diagnostics = includeDiagnostics && solutions.length === 0 ? diagnoseNoSolution(diagnosticInput) : [];

  if (includeDiagnostics && solutions.length === 0 && truncated) {
    diagnostics.unshift({
      title: "Recherche trop large",
      detail: "la limite de sécurité a été atteinte avant d'explorer toutes les possibilités. Assouplir un critère ou réduire les combinaisons autorisées peut aider.",
    });
  }

  return {
    errors: [],
    solutions,
    checked,
    truncated,
    diagnostics,
    patternSuggestions: solutions.length === 0 ? buildPatternSuggestions(classrooms, totals) : [],
  };
}

// Initialisation de la page : chargement, rendu et sauvegarde silencieuse.
loadSavedState();
applyStateToInputs();
renderClassrooms();
renderConstraints();
saveNow();
resultsArea.innerHTML = "<p class=\"empty-state\">Cliquez sur Calculer pour lancer la recherche.</p>";
