const LEVELS = ["PS", "MS", "GS"];

const MULTI_PATTERNS = {
  "PS-MS": ["PS", "MS"],
  "PS-GS": ["PS", "GS"],
  "MS-GS": ["MS", "GS"],
  "PS-MS-GS": ["PS", "MS", "GS"],
};

const CONSTRAINT_PATTERNS = ["ANY", ...LEVELS, ...Object.keys(MULTI_PATTERNS)];

const DEFAULT_LIMIT = 100;
const SEARCH_LIMIT = 200000;

function toInt(value, fallback = 0) {
  const number = Number.parseInt(value, 10);
  return Number.isFinite(number) ? Math.max(0, number) : fallback;
}

function patternKey(levels) {
  return levels.join("-");
}

function normalizeInput(input) {
  const classes = Array.isArray(input.classes) ? input.classes : [];
  const normalizedClasses = classes.map((item, index) => {
    const allowedSingle = Array.isArray(item.allowedSingle) ? item.allowedSingle : LEVELS;
    const allowedMulti = Array.isArray(item.allowedMulti) ? item.allowedMulti : Object.keys(MULTI_PATTERNS);
    return {
      id: String(item.id || `class-${index + 1}`),
      name: String(item.name || `Classe ${index + 1}`).trim() || `Classe ${index + 1}`,
      maxStudents: toInt(item.maxStudents, 25),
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
      classId: String(item.classId || ""),
      pattern: CONSTRAINT_PATTERNS.includes(item.pattern) ? item.pattern : "ANY",
      level: String(item.level || ""),
      min: toInt(item.min, 0),
      max: item.max === "" || item.max == null ? null : toInt(item.max, 0),
    }))
    .filter((item) => item.classId && LEVELS.includes(item.level));

  return {
    classes: normalizedClasses,
    totals,
    multiMinimums,
    constraints: normalizedConstraints,
    limit: Math.max(1, Math.min(toInt(input.limit, DEFAULT_LIMIT), 500)),
  };
}

function getConstraintMap(constraints) {
  const map = new Map();
  for (const constraint of constraints) {
    const key = `${constraint.classId}:${constraint.level}`;
    if (!map.has(key)) {
      map.set(key, []);
    }
    map.get(key).push(constraint);
  }
  return map;
}

function buildOptions(classItem) {
  const options = [];

  if (classItem.allowSingle) {
    for (const level of classItem.allowedSingle) {
      options.push([level]);
    }
  }

  if (classItem.allowMulti) {
    for (const key of classItem.allowedMulti) {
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

function getBounds(classItem, levels, remaining, constraintMap, multiMinimums) {
  const currentPattern = patternKey(levels);
  const isMultiLevel = levels.length > 1;

  return levels.map((level) => {
    const constraints = constraintMap.get(`${classItem.id}:${level}`) || [];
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

function enumerateCounts(classItem, levels, remaining, constraintMap, multiMinimums, onCounts) {
  const bounds = getBounds(classItem, levels, remaining, constraintMap, multiMinimums);
  if (bounds.some((bound) => bound.min > bound.max)) return;

  const counts = { PS: 0, MS: 0, GS: 0 };

  function minNeededAfter(position) {
    return bounds.slice(position).reduce((sum, bound) => sum + bound.min, 0);
  }

  function walk(position, used) {
    if (position === bounds.length) {
      if (used <= classItem.maxStudents) {
        onCounts({ ...counts });
      }
      return;
    }

    const bound = bounds[position];
    const maxForCapacity = classItem.maxStudents - used - minNeededAfter(position + 1);
    const max = Math.min(bound.max, maxForCapacity);

    for (let value = bound.min; value <= max; value += 1) {
      counts[bound.level] = value;
      walk(position + 1, used + value);
      counts[bound.level] = 0;
    }
  }

  walk(0, 0);
}

function canStillFill(classOptions, classes, startIndex, remaining) {
  const futureCapacity = classes.slice(startIndex).reduce((sum, item) => sum + item.maxStudents, 0);
  const remainingTotal = LEVELS.reduce((sum, level) => sum + remaining[level], 0);
  if (remainingTotal > futureCapacity) return false;

  for (const level of LEVELS) {
    if (remaining[level] === 0) continue;

    let capacityForLevel = 0;
    for (let index = startIndex; index < classes.length; index += 1) {
      if (classOptions[index].some((option) => option.includes(level))) {
        capacityForLevel += classes[index].maxStudents;
      }
    }

    if (capacityForLevel < remaining[level]) {
      return false;
    }
  }

  return true;
}

function scoreSolution(assignments, totalStudents) {
  const target = totalStudents / assignments.length;
  const spread = assignments.reduce((sum, item) => sum + Math.abs(item.total - target), 0);
  const overloaded = assignments.reduce((sum, item) => sum + Math.max(0, item.total - item.maxStudents), 0);
  return Number((spread + overloaded * 1000).toFixed(2));
}

function formatSolution(classes, assignments, totalStudents) {
  const formattedClasses = assignments.map((assignment, index) => ({
    name: classes[index].name,
    maxStudents: classes[index].maxStudents,
    total: LEVELS.reduce((sum, level) => sum + assignment.counts[level], 0),
    levels: { ...assignment.counts },
    pattern: assignment.pattern,
  }));

  return {
    score: scoreSolution(formattedClasses, totalStudents),
    totalStudents,
    classes: formattedClasses,
  };
}

function validate(classes, totals) {
  const errors = [];
  const totalStudents = LEVELS.reduce((sum, level) => sum + totals[level], 0);
  const totalCapacity = classes.reduce((sum, item) => sum + item.maxStudents, 0);

  if (classes.length === 0) errors.push("Ajoutez au moins une classe.");
  if (totalStudents === 0) errors.push("Ajoutez au moins un élève.");
  if (totalStudents > totalCapacity) errors.push("Le nombre d'élèves dépasse la capacité totale des classes.");

  for (const classItem of classes) {
    if (!classItem.allowSingle && !classItem.allowMulti) {
      errors.push(`${classItem.name} n'accepte aucun type de niveau.`);
    }
    if (classItem.maxStudents === 0) {
      errors.push(`${classItem.name} a une capacité maximale de 0.`);
    }
  }

  return errors;
}

function solve(rawInput) {
  const { classes, totals, multiMinimums, constraints, limit } = normalizeInput(rawInput);
  const errors = validate(classes, totals);
  if (errors.length > 0) {
    return { errors, solutions: [], checked: 0, truncated: false };
  }

  const constraintMap = getConstraintMap(constraints);
  const classOptions = classes.map(buildOptions);
  const optionlessClass = classOptions.findIndex((options) => options.length === 0);
  if (optionlessClass !== -1) {
    return {
      errors: [`${classes[optionlessClass].name} n'a aucune combinaison de niveaux possible.`],
      solutions: [],
      checked: 0,
      truncated: false,
    };
  }

  const totalStudents = LEVELS.reduce((sum, level) => sum + totals[level], 0);
  const solutions = [];
  let checked = 0;
  let truncated = false;

  function search(classIndex, remaining, assignments) {
    if (solutions.length >= limit) {
      return;
    }

    if (checked >= SEARCH_LIMIT) {
      truncated = true;
      return;
    }

    if (classIndex === classes.length) {
      checked += 1;
      if (LEVELS.every((level) => remaining[level] === 0)) {
        solutions.push(formatSolution(classes, assignments, totalStudents));
      }
      return;
    }

    if (!canStillFill(classOptions, classes, classIndex, remaining)) {
      return;
    }

    const classItem = classes[classIndex];
    for (const pattern of classOptions[classIndex]) {
      enumerateCounts(classItem, pattern, remaining, constraintMap, multiMinimums, (counts) => {
        checked += 1;
        const nextRemaining = {};

        for (const level of LEVELS) {
          nextRemaining[level] = remaining[level] - counts[level];
        }

        if (LEVELS.some((level) => nextRemaining[level] < 0)) {
          return;
        }

        if (!canStillFill(classOptions, classes, classIndex + 1, nextRemaining)) {
          return;
        }

        assignments.push({ pattern, counts });
        search(classIndex + 1, nextRemaining, assignments);
        assignments.pop();
      });

      if (solutions.length >= limit || checked >= SEARCH_LIMIT) return;
    }
  }

  search(0, { ...totals }, []);

  solutions.sort((left, right) => left.score - right.score);

  return {
    errors: [],
    solutions,
    checked,
    truncated,
  };
}

module.exports = { solve, LEVELS, MULTI_PATTERNS };
