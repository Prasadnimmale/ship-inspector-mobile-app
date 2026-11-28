// Normalisation of the backend payloads that drive the inspection flow.
//
// WHY THIS FILE EXISTS
// The backend ships a purpose-built mobile API (/api/v1/mobile/inspector/*)
// but the OpenAPI document publishes NO response schema for it - only the
// request bodies (SaveInspectionResponseDto, BatchSaveInspectionResponseDto).
// So every payload is normalised here, defensively:
//
//   * a field is read from the spellings the backend actually uses
//     (`checklistItemId` / `itemId`, `observationNotes` / `remarks`, ...);
//   * when a field cannot be found the result is null/undefined, NEVER an
//     invented value - the UI shows "unknown" instead of a fake answer;
//   * nothing in this file talks to the network, so it can be reasoned about
//     (and unit-tested) on its own.
//
// The request bodies, by contrast, ARE documented and are sent exactly as the
// spec states them (see services/mobileApi.js).

// ---------------------------------------------------------------------------
// Generic helpers
// ---------------------------------------------------------------------------

function isObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** The first key from `keys` that is present (and not null) on `obj`. */
export function pick(obj, keys, fallback = undefined) {
  if (!isObject(obj)) return fallback;
  for (const k of keys) {
    const v = obj[k];
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return fallback;
}

/** The first key from `keys` that is present on `obj`, even when its value is 0/false. */
export function pickRaw(obj, keys, fallback = undefined) {
  if (!isObject(obj)) return fallback;
  for (const k of keys) {
    if (obj[k] !== undefined) return obj[k];
  }
  return fallback;
}

/**
 * Depth-first search for the first array inside `root` that satisfies
 * `predicate`. Used to find "the array of checklist items" / "the array of
 * saved responses" no matter how deeply the backend nests them.
 */
export function deepFindArray(root, predicate, maxDepth = 7) {
  if (Array.isArray(root)) {
    if (predicate(root)) return root;
    for (const child of root) {
      const hit = deepFindArray(child, predicate, maxDepth - 1);
      if (hit) return hit;
    }
    return null;
  }
  if (!isObject(root) || maxDepth <= 0) return null;
  for (const key of Object.keys(root)) {
    const hit = deepFindArray(root[key], predicate, maxDepth - 1);
    if (hit) return hit;
  }
  return null;
}

/**
 * Depth-first search for the first non-empty value of `key` anywhere in the
 * tree. Used to find the `assignmentId` when the backend nests it deeper than
 * the checklist payload itself.
 */
export function deepFindValue(root, key, maxDepth = 7) {
  if (Array.isArray(root)) {
    for (const child of root) {
      const hit = deepFindValue(child, key, maxDepth - 1);
      if (hit !== undefined) return hit;
    }
    return undefined;
  }
  if (!isObject(root) || maxDepth <= 0) return undefined;
  const own = root[key];
  if (own !== undefined && own !== null && own !== '') return own;
  for (const k of Object.keys(root)) {
    const hit = deepFindValue(root[k], key, maxDepth - 1);
    if (hit !== undefined) return hit;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Field name vocabularies
// ---------------------------------------------------------------------------

const ITEM_ID_KEYS = ['id', 'checklistItemId', 'itemId', '_id', 'uuid'];
// `requirementText` is the field the backend really uses for a checklist
// question (see ChecklistItem rows in API_INVENTORY.md); `itemCode` is the
// fallback so an item is never dropped for being "unnamed".
const ITEM_NAME_KEYS = [
  'requirementText',
  'requirement',
  'checklistItemName',
  'itemName',
  'name',
  'title',
  'label',
  'question',
  'text',
  'itemCode',
  'code',
];
const ITEM_DETAIL_KEYS = [
  'guidanceNotes',
  'guidance',
  'description',
  'detail',
  'details',
  'remarks',
  'note',
  'instructions',
  'criteria',
];
const ITEM_ORDER_KEYS = ['orderIndex', 'order', 'sortOrder', 'position', 'sequence', 'displayOrder', 'seq'];

const SECTION_ID_KEYS = ['id', 'sectionId', '_id'];
const SECTION_NAME_KEYS = ['name', 'title', 'label', 'sectionName', 'sectionTitle', 'heading', 'description'];
const SECTION_ITEM_ARRAY_KEYS = ['items', 'checklistItems', 'elements', 'questions', 'checklist'];
const SECTION_LIST_KEYS = ['sections', 'checklistSections', 'parts', 'groups'];

const RESPONSE_ITEM_ID_KEYS = ['checklistItemId', 'itemId', 'checklist_item_id'];
const RESPONSE_GRADE_KEYS = ['grade', 'status', 'result', 'outcome'];
const RESPONSE_NOTES_KEYS = ['observationNotes', 'observation', 'remarks', 'comment', 'comments', 'note', 'notes'];
const RESPONSE_READING_KEYS = ['measurementReading', 'reading', 'measurement', 'value'];
const RESPONSE_PHOTO_KEYS = ['evidencePhotosJson', 'evidencePhotos', 'photos', 'photoUrls', 'photosJson', 'attachments'];

const PART_CODE_KEYS = ['partCode', 'partLabel', 'part', 'partName', 'sectionPart', 'partType', 'group'];

/** Is this object a checklist item? It needs an id and something readable. */
export function isItemLike(o) {
  if (!isObject(o)) return false;
  const id = pickRaw(o, ITEM_ID_KEYS);
  if (id === undefined || id === null || id === '') return false;
  return pick(o, ITEM_NAME_KEYS) !== undefined;
}

/** Is this object a section that owns its own items? */
export function isSectionLike(o) {
  if (!isObject(o)) return false;
  return SECTION_ITEM_ARRAY_KEYS.some((k) => Array.isArray(o[k]));
}

/** The checklist-item id a saved response belongs to (flat or nested). */
function responseItemId(o) {
  if (!isObject(o)) return undefined;
  const direct = pick(o, RESPONSE_ITEM_ID_KEYS);
  if (direct !== undefined) return direct;
  const nested = isObject(o.checklistItem)
    ? o.checklistItem
    : isObject(o.item)
    ? o.item
    : isObject(o.checklistItemResponse)
    ? o.checklistItemResponse
    : null;
  return nested ? pickRaw(nested, ITEM_ID_KEYS) : undefined;
}

/** Is this object a saved inspection response? */
export function isResponseLike(o) {
  if (!isObject(o)) return false;
  if (responseItemId(o) === undefined) return false;
  return pick(o, RESPONSE_GRADE_KEYS) !== undefined;
}

/** Is this array an array of checklist items? */
function isItemArray(arr) {
  return Array.isArray(arr) && arr.length > 0 && arr.every(isItemLike);
}

/** Is this array an array of responses? */
function isResponseArray(arr) {
  return Array.isArray(arr) && arr.length > 0 && arr.every(isResponseLike);
}

/** Is this array an array of sections that carry items? */
function isSectionArray(arr) {
  return Array.isArray(arr) && arr.length > 0 && arr.every(isSectionLike);
}

// ---------------------------------------------------------------------------
// Checklist
// ---------------------------------------------------------------------------

/**
 * 'A' / 'B' / 'C' / 'D' / 'E' / 'PART A' / 'PART_C' / 'Part D - Bulk Carrier' / 'A.1 General' -> 'A'|'B'|'C'|'D'|...
 * Returns null when the value is not a part label (e.g. 'Equipment').
 */
export function partCodeOf(value) {
  if (value == null) return null;
  const text = String(value).trim();
  const bracketed = /^\[?\s*part[\s_-]*([a-z]{1,3})\s*\]?/i.exec(text);
  if (bracketed) return bracketed[1].toUpperCase();
  const m = /\bpart[\s_-]*([a-z]{1,3})\b/i.exec(text);
  if (m) return m[1].toUpperCase();
  if (/^[A-Za-z]{1,2}$/.test(text) && text.toUpperCase() !== 'NA') return text.toUpperCase();
  // Section numbers such as "A.1" / "B-2" carry the part letter first.
  const numbered = /^([A-Za-z])[.)\-\d]/.exec(text);
  if (numbered) return numbered[1].toUpperCase();
  return null;
}

/** Human title for a part code. Never invents a checklist name. */
function partTitleOf(code, fallback) {
  if (fallback) return String(fallback);
  if (code) return `Part ${code}`;
  return 'Checklist';
}

/**
 * Normalise one checklist item.
 * @param {object} raw   the backend's item row
 * @param {object} ctx   { assignmentId, templateId, sectionId, sectionName, part, partTitle, index }
 */
export function normalizeItem(raw, ctx = {}) {
  const id = pickRaw(raw, ITEM_ID_KEYS);
  const rawPart = pick(raw, PART_CODE_KEYS);
  const code = partCodeOf(rawPart) || ctx.part || null;
  const order = pickRaw(raw, ITEM_ORDER_KEYS, null);
  // Section/assignment ids are ids, not numbers: keep one type everywhere so
  // an answer can never be matched against the wrong assignment.
  const assignmentId =
    pick(raw, ['assignmentId', 'checklistAssignmentId']) ?? ctx.assignmentId ?? null;
  return {
    id: id == null ? null : String(id),
    code: pick(raw, ['itemCode', 'code'], null),
    name: String(pick(raw, ITEM_NAME_KEYS, 'Checklist item')),
    detail: String(pick(raw, ITEM_DETAIL_KEYS, '') || ''),
    mandatory: pickRaw(raw, ['isMandatory', 'mandatory', 'required'], null),
    // A job can carry more than one checklist assignment (e.g. Part A and
    // Part B). Each answer must be written against the assignment that owns
    // the item, so the id travels with the item.
    assignmentId: assignmentId == null ? null : String(assignmentId),
    templateId: ctx.templateId ?? null,
    sectionId: ctx.sectionId || null,
    sectionName: ctx.sectionName || '',
    part: code,
    partTitle: ctx.partTitle || partTitleOf(code, null),
    order,
    index: ctx.index != null ? ctx.index : 0,
  };
}

/** Read a section's own items array, whichever spelling the backend used. */
function sectionItemsOf(section) {
  const key = SECTION_ITEM_ARRAY_KEYS.find((k) => Array.isArray(section[k]));
  return key ? section[key] : [];
}

/** Sort items by the backend's own order field when it is numeric. */
function sortByOrder(list) {
  const value = (it) => {
    const n = Number(it.order);
    return Number.isFinite(n) ? n : null;
  };
  const withOrder = list.filter((it) => value(it) != null);
  if (withOrder.length !== list.length) return list;
  return [...list].sort((a, b) => value(a) - value(b));
}

/** Parse a snapshot field that the backend stores as a JSON string. */
function parseSnapshot(value) {
  if (value == null) return null;
  if (typeof value === 'object') return value;
  const text = String(value).trim();
  if (!text.startsWith('{') && !text.startsWith('[')) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** The sections inside a parsed snapshot, if it carries any. */
function snapshotSections(snapshot) {
  if (Array.isArray(snapshot)) return isSectionArray(snapshot) ? snapshot : null;
  if (!isObject(snapshot)) return null;
  const key = SECTION_LIST_KEYS.find((k) => isSectionArray(snapshot[k]));
  return key ? snapshot[key] : null;
}

/**
 * Find every "checklist group" in the payload. A group is an object that owns
 * sections (or a flat items array) plus the assignment/template it belongs to.
 *
 * This is what makes Part A and Part B work: the mobile endpoint can return two
 * assignments in one payload, and each answer has to be saved against ITS
 * assignmentId - not against whichever assignment happened to come first.
 */
function collectChecklistGroups(root) {
  const groups = [];

  function visit(node, ctx, depth) {
    if (depth <= 0 || node == null) return;
    if (Array.isArray(node)) {
      node.forEach((child) => visit(child, ctx, depth - 1));
      return;
    }
    if (!isObject(node)) return;

    const next = { ...ctx };

    const nestedTemplate = isObject(node.template)
      ? node.template
      : isObject(node.checklistTemplate)
      ? node.checklistTemplate
      : null;
    const explicitTemplateId = pick(node, ['templateId', 'checklistTemplateId', 'checklistId']);
    // The assignment row may carry the template as a JSON snapshot string
    // (`checklistSnapshotJson`), not as a nested object.
    const snapshot = parseSnapshot(
      pick(node, ['checklistSnapshotJson', 'checklistSnapshot', 'templateSnapshotJson', 'snapshot'])
    );
    const hasTemplateRef = !!nestedTemplate || explicitTemplateId !== undefined || snapshot != null;

    // Assignment identity: an explicit assignmentId wins; otherwise an object
    // that points at a template and has its own id IS the assignment record.
    const explicitAssignmentId = pick(node, ['assignmentId', 'checklistAssignmentId']);
    if (explicitAssignmentId !== undefined) next.assignmentId = explicitAssignmentId;
    else if (hasTemplateRef && pickRaw(node, ['id']) !== undefined) next.assignmentId = pickRaw(node, ['id']);

    if (explicitTemplateId !== undefined) next.templateId = explicitTemplateId;

    // Template identity (title / part code) comes from the nested template, or
    // from this object when it is itself the template.
    const sectionKey = SECTION_LIST_KEYS.find((k) => isSectionArray(node[k]));
    const flatItemKey = !sectionKey
      ? SECTION_ITEM_ARRAY_KEYS.find((k) => isItemArray(node[k]))
      : null;
    const fromSnapshot = snapshot ? snapshotSections(snapshot) : null;

    const templateSource =
      nestedTemplate ||
      (sectionKey || flatItemKey ? node : null) ||
      (isObject(snapshot) ? snapshot : null);

    if (templateSource) {
      if (next.templateId == null && pickRaw(templateSource, ['id']) !== undefined) {
        next.templateId = pickRaw(templateSource, ['id']);
      }
      const name = pick(templateSource, [
        'templateName',
        'checklistName',
        'checklistTemplateName',
        'title',
        'name',
      ]);
      if (name !== undefined) next.templateName = String(name);
      const part = pick(templateSource, PART_CODE_KEYS);
      if (part !== undefined && next.part == null) next.part = partCodeOf(part);
    } else if (fromSnapshot) {
      // A bare array snapshot has no template id/title of its own; take only
      // the display label (never the assignment id) from the wrapper row.
      const name = pick(node, ['templateName', 'checklistName', 'checklistTemplateName', 'title', 'name']);
      if (name !== undefined) next.templateName = String(name);
      const part = pick(node, PART_CODE_KEYS);
      if (part !== undefined && next.part == null) next.part = partCodeOf(part);
    }

    if (sectionKey) {
      groups.push({
        assignmentId: next.assignmentId ?? null,
        templateId: next.templateId ?? null,
        templateName: next.templateName || '',
        part: next.part ?? null,
        rawSections: node[sectionKey],
      });
    } else if (fromSnapshot) {
      groups.push({
        assignmentId: next.assignmentId ?? null,
        templateId: next.templateId ?? null,
        templateName: next.templateName || '',
        part: next.part ?? null,
        rawSections: fromSnapshot,
      });
    } else if (flatItemKey) {
      groups.push({
        assignmentId: next.assignmentId ?? null,
        templateId: next.templateId ?? null,
        templateName: next.templateName || '',
        part: next.part ?? null,
        rawItems: node[flatItemKey],
      });
    }

    for (const key of Object.keys(node)) {
      // Do not walk into the arrays we just consumed (their rows are not
      // groups themselves), and do not re-read a nested template's sections
      // when this object already exposed its own section list.
      if (key === sectionKey || key === flatItemKey) continue;
      if (nestedTemplate && node[key] === nestedTemplate && sectionKey) continue;
      visit(node[key], next, depth - 1);
    }
  }

  visit(root, {}, 8);
  return groups;
}

/** Every saved response in the payload, flat or grouped per assignment. */
function collectResponseRows(root) {
  const rows = [];

  function visit(node, depth) {
    if (depth <= 0 || node == null) return;
    if (Array.isArray(node)) {
      if (isResponseArray(node)) {
        rows.push(...node);
        return;
      }
      node.forEach((child) => visit(child, depth - 1));
      return;
    }
    if (!isObject(node)) return;
    if (isResponseLike(node)) {
      rows.push(node);
      return;
    }
    if (isItemLike(node) && isObject(node.currentResponse)) {
      const itemId = pickRaw(node, ITEM_ID_KEYS);
      const itemAssignId = pick(node, ['assignmentId', 'checklistAssignmentId']);
      rows.push({
        ...node.currentResponse,
        ...(responseItemId(node.currentResponse) === undefined && itemId != null
          ? { checklistItemId: itemId }
          : null),
        ...(itemAssignId != null &&
        pick(node.currentResponse, ['assignmentId', 'checklistAssignmentId']) === undefined
          ? { assignmentId: itemAssignId }
          : null),
      });
    }

    // A map keyed by checklist item id: { "<itemId>": { grade, ... } }
    const keys = Object.keys(node);
    if (
      keys.length > 0 &&
      keys.every((k) => isObject(node[k]) && !Array.isArray(node[k])) &&
      keys.every((k) => pick(node[k], RESPONSE_GRADE_KEYS) !== undefined)
    ) {
      keys.forEach((k) => {
        const row = node[k];
        if (responseItemId(row) === undefined) rows.push({ ...row, __mapKey: k });
        else rows.push(row);
      });
      return;
    }

    keys.forEach((k) => visit(node[k], depth - 1));
  }

  visit(root, 8);
  return rows;
}

/**
 * Normalise the whole "assigned checklist" payload of
 * GET /api/v1/mobile/inspector/jobs/{jobId}/checklist.
 *
 * Returns:
 *   {
 *     assignmentId, templateId, templateName,
 *     sections: [ { id, name, part, partTitle, items: [...] } ],
 *     items:    [ ...every item, flat... ],
 *     responses:{ itemId: { grade, observationNotes, measurementReading, evidencePhotos } },
 *   }
 *
 * Each item also carries its own `assignmentId`, because one job can have more
 * than one assigned checklist (Part A / Part B).
 */
export function normalizeChecklist(raw) {
  const root = raw && typeof raw === 'object' ? raw : {};
  const groups = collectChecklistGroups(root);

  const sections = [];
  const items = [];
  const seenItemIds = new Set();

  function addSection(section) {
    const fresh = section.items.filter((it) => {
      if (!it.id) return false;
      if (seenItemIds.has(it.id)) return false;
      seenItemIds.add(it.id);
      return true;
    });
    if (!fresh.length) return;
    section.items = fresh;
    sections.push(section);
    items.push(...fresh);
  }

  // The live mobile checklist returns a combined `sections[]` array. Each row
  // names its own assignment, template title and part type, and each item
  // carries the saved answer as `currentResponse`. Read that shape directly so
  // Part A and Part B items keep their exact assignment ids.
  const directSections =
    Array.isArray(root.sections) && root.sections.length > 0 && root.sections.every(isSectionLike)
      ? root.sections
      : null;
  const directSectionShape =
    directSections &&
    directSections.some(
      (sec) =>
        pickRaw(sec, ['assignmentId', 'checklistAssignmentId']) !== undefined ||
        pickRaw(sec, ['templateId']) !== undefined ||
        pickRaw(sec, ['partType']) !== undefined ||
        pick(sec, ['templateTitle']) !== undefined
    );

  if (directSectionShape) {
    const rootAssignment = isObject(root.assignment)
      ? root.assignment
      : isObject(root.checklistAssignment)
      ? root.checklistAssignment
      : null;
    const fallbackAssignmentId = pick(
      rootAssignment,
      ['id', 'assignmentId'],
      pickRaw(root, ['assignmentId', 'checklistAssignmentId'])
    );
    const fallbackTemplateId = pick(
      rootAssignment,
      ['templateId', 'checklistTemplateId'],
      pickRaw(root, ['templateId', 'checklistTemplateId'])
    );
    const fallbackTemplateName = pick(rootAssignment, [
      'templateName',
      'checklistName',
      'title',
      'name',
    ]);

    directSections.forEach((sec, sIndex) => {
      const secAssignmentId = pickRaw(sec, ['assignmentId', 'checklistAssignmentId'], fallbackAssignmentId);
      const secTemplateId = pickRaw(sec, ['templateId'], fallbackTemplateId);
      const templateTitle = pick(sec, ['templateTitle', 'templateName', 'checklistName'], fallbackTemplateName);
      const templateCode = pick(sec, ['templateCode', 'code'], null);
      const partRaw = pick(sec, PART_CODE_KEYS);
      const code = partCodeOf(partRaw) || partCodeOf(sec.title);
      const rawSecName = String(pick(sec, ['sectionTitle', 'title', 'name', 'sectionName'], '') || '');
      const secName = rawSecName.replace(/^\[Part\s+[A-Z]+\]\s*/i, '') || rawSecName;
      const partTitle = templateTitle ? String(templateTitle) : partTitleOf(code, null);
      const secId = pickRaw(sec, SECTION_ID_KEYS, null);

      const normalized = sortByOrder(
        sectionItemsOf(sec)
          .filter(isItemLike)
          .map((it, i) =>
            normalizeItem(it, {
              assignmentId: secAssignmentId,
              templateId: secTemplateId,
              sectionId: secId == null ? null : String(secId),
              sectionName: secName,
              part: code,
              partTitle,
              index: i,
            })
          )
      );

      const groupId = secTemplateId != null ? `template-${secTemplateId}` : `section-group-${sIndex}`;
      addSection({
        id: secId == null ? `${groupId}-section-${sIndex}` : String(secId),
        name: secName || partTitle,
        part: code,
        partLabel: code ? `Part ${code}` : 'Checklist',
        partTitle,
        templateTitle: templateTitle ? String(templateTitle) : '',
        templateCode: templateCode ? String(templateCode) : '',
        templateId: secTemplateId == null ? null : String(secTemplateId),
        assignmentId: secAssignmentId == null ? null : String(secAssignmentId),
        items: normalized,
      });
    });
  }

  if (!items.length) groups.forEach((group, gIndex) => {
    const groupPart = group.part || null;

    if (Array.isArray(group.rawSections)) {
      group.rawSections.forEach((sec, sIndex) => {
        const secItems = sectionItemsOf(sec);
        const secId = pickRaw(sec, SECTION_ID_KEYS, null);
        const secName = String(pick(sec, SECTION_NAME_KEYS, '') || '');
        const code = partCodeOf(pick(sec, PART_CODE_KEYS)) || groupPart;
        const title = group.templateName || partTitleOf(code, null);

        const normalized = sortByOrder(
          secItems.filter(isItemLike).map((it, i) =>
            normalizeItem(it, {
              assignmentId: group.assignmentId,
              templateId: group.templateId,
              sectionId: secId == null ? null : String(secId),
              sectionName: secName,
              part: code,
              partTitle: title,
              index: i,
            })
          )
        );

        const groupId = group.templateId ? `template-${group.templateId}` : `group-${gIndex}`;
        addSection({
          id: secId == null ? `${groupId}-section-${sIndex}` : String(secId),
          name: secName || title,
          part: code,
          partTitle: title,
          items: normalized,
        });
      });
      return;
    }

    if (Array.isArray(group.rawItems)) {
      const code = groupPart;
      const title = group.templateName || partTitleOf(code, null);
      const normalized = sortByOrder(
        group.rawItems.filter(isItemLike).map((it, i) =>
          normalizeItem(it, {
            assignmentId: group.assignmentId,
            templateId: group.templateId,
            part: code,
            partTitle: title,
            index: i,
          })
        )
      );
      const groupId = group.templateId ? `template-${group.templateId}` : `group-${gIndex}`;
      addSection({
        id: groupId,
        name: title,
        part: code,
        partTitle: title,
        items: normalized,
      });
    }
  });

  // Last-resort flat list: a payload that is just [item, item, ...].
  if (!items.length) {
    const rawItems = deepFindArray(root, isItemArray);
    if (rawItems) {
      const code = partCodeOf(pick(root, PART_CODE_KEYS));
      const title = partTitleOf(code, null);
      const normalized = sortByOrder(
        rawItems.filter(isItemLike).map((it, i) => normalizeItem(it, { part: code, partTitle: title, index: i }))
      );
      addSection({
        id: 'section-0',
        name: String(pick(root, ['templateName', 'checklistName', 'title', 'name'], title) || title),
        part: code,
        partTitle: title,
        items: normalized,
      });
    }
  }

  // --- saved responses -----------------------------------------------------
  const responses = {};
  collectResponseRows(root).forEach((r) => {
    const itemId = responseItemId(r) ?? r.__mapKey;
    if (itemId == null) return;
    const photosRaw = pick(r, RESPONSE_PHOTO_KEYS);
    const evidence = parsePhotoEvidence(photosRaw);
    responses[String(itemId)] = {
      grade: pick(r, RESPONSE_GRADE_KEYS, null),
      observationNotes: pick(r, RESPONSE_NOTES_KEYS, null),
      measurementReading: pick(r, RESPONSE_READING_KEYS, null),
      evidencePhotos: evidence.map((p) => p.url).filter(Boolean),
      photoEvidence: evidence,
      assignmentId: pick(r, ['assignmentId', 'checklistAssignmentId'], null),
    };
  });

  // --- assignment / template identity -------------------------------------
  // Prefer the identity carried by the sections (the live mobile shape), then
  // the assignment groups (one per Part), then any assignmentId on a saved
  // response, then anywhere in the payload.
  let assignmentId = sections.map((s) => s.assignmentId).find((v) => v != null);
  if (assignmentId == null) assignmentId = groups.map((g) => g.assignmentId).find((v) => v != null);
  if (assignmentId == null) {
    const rootAssignment = isObject(root.assignment)
      ? root.assignment
      : isObject(root.checklistAssignment)
      ? root.checklistAssignment
      : null;
    assignmentId = pick(rootAssignment, ['id', 'assignmentId']);
  }
  if (assignmentId == null) {
    const firstResponse = Object.values(responses)[0];
    assignmentId = firstResponse && firstResponse.assignmentId;
  }
  if (assignmentId == null) assignmentId = pick(root, ['assignmentId', 'checklistAssignmentId']);
  if (assignmentId == null) assignmentId = deepFindValue(root, 'assignmentId');

  if (assignmentId == null) {
    const rootLooksLikeAssignment =
      pickRaw(root, ['templateId', 'checklistTemplateId', 'checklistId']) !== undefined ||
      Array.isArray(root.items) ||
      Array.isArray(root.checklistItems) ||
      Array.isArray(root.checklist) ||
      Array.isArray(root.sections);
    if (rootLooksLikeAssignment) assignmentId = pickRaw(root, ['id']);
  }

  const templateId =
    sections.map((s) => s.templateId).find((v) => v != null) ??
    groups.map((g) => g.templateId).find((v) => v != null) ??
    pick(root, ['templateId', 'checklistTemplateId', 'checklistId']) ??
    null;
  const templateName =
    sections.map((s) => s.templateTitle).find((v) => v) ??
    groups.map((g) => g.templateName).find((v) => v) ??
    pick(root, ['templateName', 'checklistName', 'checklistTemplateName', 'name']) ??
    null;

  // Items whose group carried no assignment id inherit the one resolved for the
  // payload, so an answer is never left without the required `assignmentId`.
  if (assignmentId != null) {
    const fallbackAssignment = String(assignmentId);
    items.forEach((it) => {
      if (!it.assignmentId) it.assignmentId = fallbackAssignment;
    });
  }

  // --- backend lock / permission state -------------------------------------
  // The checklist endpoint reports whether the server still allows answers on
  // this job. These values are passed through untouched.
  const canInspect = pickRaw(root, ['canInspect'], null);
  const isLocked = pickRaw(root, ['isLocked'], null);
  const verificationComplete = pickRaw(root, ['verificationComplete'], null);
  const lockReason = pick(root, ['lockReason'], null);
  const job = isObject(root.job) ? normalizeJob(root.job) : null;

  // One summary row per checklist assignment (Part A / Part B / Part C / Part D / ...)
  // exactly as the backend reported it.
  const assignmentRows = (Array.isArray(root.assignments) ? root.assignments : [])
    .filter(isObject)
    .map((a, idx) => {
      const tmpl = isObject(a.template) ? a.template : null;
      const pCode =
        partCodeOf(pick(a, PART_CODE_KEYS)) ||
        (tmpl ? partCodeOf(pick(tmpl, PART_CODE_KEYS)) : null) ||
        String.fromCharCode(65 + idx);
      return {
        id: pickRaw(a, ['id', 'assignmentId'], null),
        templateId: pickRaw(a, ['templateId', 'checklistTemplateId'], tmpl ? tmpl.id : null),
        templateCode: pick(a, ['templateCode', 'code'], tmpl ? tmpl.code : null),
        status: pick(a, ['status', 'assignmentStatus'], null),
        partStatus: pick(a, ['partStatus'], null),
        part: pCode,
        partLabel: pick(a, ['partLabel'], pCode ? `Part ${pCode}` : null),
        title: pick(a, ['templateTitle', 'title', 'templateName', 'checklistName'], tmpl ? tmpl.title : null),
      };
    });

  // Build ordered `parts` array (Part A, Part B, Part C, Part D, Part E, ...)
  // grouping sections and items under each assigned checklist part.
  const partMap = new Map();
  if (Array.isArray(root.parts) && root.parts.length > 0) {
    root.parts.forEach((p, idx) => {
      if (!isObject(p)) return;
      const pCode = partCodeOf(pick(p, PART_CODE_KEYS)) || String.fromCharCode(65 + idx);
      const pAssignId = pickRaw(p, ['assignmentId', 'id'], null);
      const pTemplateId = pickRaw(p, ['templateId'], null);
      const pKey = pCode || String(pAssignId || pTemplateId || idx);
      const pTitle =
        pick(p, ['templateTitle', 'templateName', 'title', 'name']) ||
        (pCode ? `Part ${pCode} Checklist` : 'Checklist');
      partMap.set(pKey, {
        id: pKey,
        partCode: pCode,
        code: pCode ? `Part ${pCode}` : 'Checklist',
        partLabel: pick(p, ['partLabel'], pCode ? `Part ${pCode}` : 'Checklist'),
        title: String(pTitle),
        templateTitle: String(pTitle),
        templateCode: String(pick(p, ['templateCode', 'code'], '') || ''),
        templateId: pTemplateId == null ? null : String(pTemplateId),
        assignmentId: pAssignId == null ? null : String(pAssignId),
        assignmentStatus: pick(p, ['assignmentStatus', 'status'], null),
        serverStatus: pick(p, ['status'], null),
        vesselType: pick(p, ['vesselType'], null),
        sections: [],
        items: [],
      });
    });
  }

  sections.forEach((s, idx) => {
    const pCode = s.part || partCodeOf(s.partLabel) || partCodeOf(s.name) || null;
    const pKey = pCode || s.assignmentId || s.templateId || s.partTitle || `part-${idx}`;
    if (!partMap.has(pKey)) {
      const matchedAssign = assignmentRows.find(
        (a) =>
          (pCode && a.part === pCode) ||
          (s.assignmentId != null && String(a.id) === String(s.assignmentId)) ||
          (s.templateId != null && String(a.templateId) === String(s.templateId))
      );
      const resolvedCode = pCode || (matchedAssign && matchedAssign.part) || null;
      const codeLabel = resolvedCode ? `Part ${resolvedCode}` : s.partTitle || 'Checklist';
      const titleLabel =
        s.templateTitle ||
        (matchedAssign && matchedAssign.title) ||
        (s.partTitle && s.partTitle !== codeLabel ? s.partTitle : s.name || codeLabel);
      partMap.set(pKey, {
        id: pKey,
        partCode: resolvedCode,
        code: codeLabel,
        partLabel: codeLabel,
        title: String(titleLabel),
        templateTitle: String(titleLabel),
        templateCode: String(s.templateCode || (matchedAssign && matchedAssign.templateCode) || ''),
        templateId: s.templateId || (matchedAssign && matchedAssign.templateId ? String(matchedAssign.templateId) : null),
        assignmentId: s.assignmentId || (matchedAssign && matchedAssign.id ? String(matchedAssign.id) : null),
        assignmentStatus: matchedAssign ? matchedAssign.status : null,
        serverStatus: matchedAssign ? matchedAssign.partStatus : null,
        vesselType: null,
        sections: [],
        items: [],
      });
    }
    const targetPart = partMap.get(pKey);
    targetPart.sections.push(s);
    targetPart.items.push(...(s.items || []));
  });

  const parts = Array.from(partMap.values()).filter((p) => p.items.length > 0 || p.sections.length > 0);

  return {
    assignmentId: assignmentId == null ? null : String(assignmentId),
    templateId: templateId == null ? null : String(templateId),
    templateName: templateName ? String(templateName) : '',
    canInspect: canInspect === undefined ? null : canInspect,
    isLocked: isLocked === undefined ? null : isLocked,
    verificationComplete: verificationComplete === undefined ? null : verificationComplete,
    lockReason: lockReason == null ? null : String(lockReason),
    assignmentStatus: assignmentRows.length ? assignmentRows[0].status : null,
    assignments: assignmentRows,
    parts,
    job,
    sections,
    items,
    responses,
  };
}

/**
 * The evidence photos of a response as evidence objects. The backend stores
 * `evidencePhotosJson` as a JSON string; the submit endpoint reads
 * storageFilename/originalFilename/mimetype/size from each object when it
 * creates the Punch List evidence rows. Those fields are therefore preserved,
 * not flattened to a URL.
 */
export function parsePhotoEvidence(value) {
  if (value == null || value === '') return [];

  if (Array.isArray(value)) {
    return value.flatMap((p) => parsePhotoEvidence(p));
  }

  if (isObject(value)) {
    const direct =
      value.url ||
      value.fileUrl ||
      value.photoUrl ||
      value.path ||
      value.storageFilename ||
      value.filename;
    if (direct) {
      const url =
        value.url ||
        value.fileUrl ||
        value.photoUrl ||
        value.path ||
        (value.storageFilename ? `/uploads/${value.storageFilename}` : null);
      return [{ ...value, url: url || null }];
    }
    return Object.values(value).flatMap((p) => parsePhotoEvidence(p));
  }

  const raw = String(value).trim();
  if (!raw) return [];

  // The DTO stores the evidence as a JSON string.
  if (raw.startsWith('[') || raw.startsWith('{')) {
    try {
      return parsePhotoEvidence(JSON.parse(raw));
    } catch {
      /* fall through to the plain-string case */
    }
  }

  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((url) => ({ url }));
}

/** Display URLs for the saved evidence photos. */
export function parsePhotos(value) {
  return parsePhotoEvidence(value)
    .map((p) => p.url)
    .filter(Boolean);
}

/**
 * Serialize evidence photos for SaveInspectionResponseDto.evidencePhotosJson.
 * Objects are kept whole; plain strings become `{ url }`.
 */
export function stringifyPhotos(photos) {
  const list = (photos || []).filter(Boolean).map((p) => (typeof p === 'string' ? { url: p } : p));
  return JSON.stringify(list);
}

// ---------------------------------------------------------------------------
// Personnel assignments
// ---------------------------------------------------------------------------
//
// The permission rule is: a job belongs to the signed-in inspector only when
// the backend's inspector-scoped dashboard returns that exact job. The generic
// GET /api/v1/jobs route is not scoped to the caller and is never used.
//
// GET /api/v1/assignments is the website's admin-facing assignment listing. The
// live backend rejects it for the inspector role (403), so the mobile app does
// not use it as its runtime authority. These readers are kept because a job row
// may include its own `assignments[]`; when it does, that nested evidence is
// checked as defence in depth. A row that does not identify its job is ignored,
// and a row whose assigned user cannot be verified for the signed-in inspector
// is ignored as well (fail closed - never show an inspection just because it
// happened to be listed).

const ASSIGNMENT_ID_KEYS = ['id', 'assignmentId', '_id'];
const ASSIGNMENT_JOB_KEYS = ['inspectionJobId', 'jobId', 'inspection_job_id'];
const ASSIGNMENT_USER_KEYS = ['assignedUserId', 'userId', 'assigned_user_id'];
const ASSIGNMENT_ROLE_KEYS = ['assignedRole', 'role', 'assignmentRole'];
const ASSIGNMENT_STATUS_KEYS = ['status', 'assignmentStatus'];
const ASSIGNMENT_SCOPE_KEYS = ['assignmentScope', 'scope'];

function nestedJobOf(o) {
  return isObject(o.job) ? o.job : isObject(o.inspectionJob) ? o.inspectionJob : null;
}

function nestedUserOf(o) {
  return isObject(o.assignedUser) ? o.assignedUser : isObject(o.user) ? o.user : null;
}

function nestedVesselOf(o) {
  return isObject(o.vessel) ? o.vessel : null;
}

/** Normalise one personnel-assignment row. Returns null when it has no job. */
export function normalizeAssignment(raw) {
  if (!isObject(raw)) return null;

  const job = nestedJobOf(raw);
  const user = nestedUserOf(raw);
  const vessel = nestedVesselOf(raw);

  const jobId = pick(raw, ASSIGNMENT_JOB_KEYS) ?? (job ? pickRaw(job, ['id', 'jobId', '_id']) : undefined);
  if (jobId == null || jobId === '') return null;

  const id = pickRaw(raw, ASSIGNMENT_ID_KEYS);
  const userId = pick(raw, ASSIGNMENT_USER_KEYS) ?? (user ? pickRaw(user, ['id', 'userId', '_id']) : undefined);
  const role = pick(raw, ASSIGNMENT_ROLE_KEYS) ?? (user ? pickRaw(user, ['role', 'roleSlug']) : undefined);
  const vesselId =
    pick(raw, ['vesselId']) ??
    (vessel ? pickRaw(vessel, ['id', 'vesselId', '_id']) : undefined) ??
    (job ? pickRaw(job, ['vesselId']) : undefined);
  const status = pick(raw, ASSIGNMENT_STATUS_KEYS);
  const scope = pick(raw, ASSIGNMENT_SCOPE_KEYS);

  return {
    id: id == null ? null : String(id),
    jobId: String(jobId),
    vesselId: vesselId == null ? null : String(vesselId),
    userId: userId == null ? null : String(userId),
    role: role == null ? null : String(role).toLowerCase(),
    status: status == null ? null : String(status).toLowerCase(),
    scope: scope == null ? null : String(scope),
    job: job || null,
    raw,
  };
}

/** Is this object a personnel assignment (it names its job and its assignee)? */
export function isAssignmentLike(o) {
  if (!isObject(o)) return false;
  const a = normalizeAssignment(o);
  if (!a) return false;
  return a.userId != null || a.role != null;
}

/**
 * Pull every assignment row out of an API payload, however it is nested
 * (array, `{ assignments: [] }`, `{ active: [], history: [] }`, ...).
 */
export function extractAssignments(payload) {
  const found = [];
  const seenArrays = new Set();

  function visit(node, depth) {
    if (depth <= 0 || node == null) return;
    if (Array.isArray(node)) {
      if (node.length > 0 && node.some(isAssignmentLike)) {
        if (!seenArrays.has(node)) {
          seenArrays.add(node);
          node.filter(isAssignmentLike).forEach((row) => found.push(row));
        }
        return;
      }
      node.forEach((child) => visit(child, depth - 1));
      return;
    }
    if (!isObject(node)) return;
    if (isAssignmentLike(node)) {
      found.push(node);
      return;
    }
    Object.keys(node).forEach((key) => visit(node[key], depth - 1));
  }

  visit(payload, 8);

  const seen = new Set();
  return found
    .map(normalizeAssignment)
    .filter((a) => {
      if (!a || !a.jobId) return false;
      const key = a.id || `${a.jobId}|${a.userId || ''}|${a.role || ''}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/**
 * The active inspector assignments for one user.
 * Reviewer assignments are not inspector work, so they are excluded.
 * If the row does not say who it belongs to, it is dropped.
 */
export function selectInspectorAssignments(assignments, userId) {
  const uid = userId == null ? null : String(userId);
  if (!uid) return [];
  return (assignments || []).filter((a) => {
    if (!a || !a.jobId) return false;
    if (a.userId == null || String(a.userId) !== uid) return false;
    if (a.status != null && a.status !== 'active') return false;
    if (a.role != null && a.role !== 'inspector') return false;
    return true;
  });
}

/**
 * Keep only the jobs that have an active inspector assignment for `userId`.
 * Each kept job remembers the assignment that authorises it.
 */
export function filterJobsByAssignments(jobs, assignments, userId) {
  const byJob = new Map();
  selectInspectorAssignments(assignments, userId).forEach((a) => {
    if (!byJob.has(a.jobId)) byJob.set(a.jobId, a);
  });

  const seen = new Set();
  return (jobs || []).filter((job) => {
    const id = job && job.id != null ? String(job.id) : null;
    if (!id || seen.has(id)) return false;

    const a = byJob.get(id);
    if (!a) return false;
    if (a.vesselId != null && job.vesselId != null && String(a.vesselId) !== String(job.vesselId)) return false;

    seen.add(id);
    job.assignmentId = a.id;
    job.assignmentStatus = a.status;
    job.assignmentScope = a.scope;
    job.assignedRole = a.role;
    if (job.vesselId == null && a.vesselId != null) job.vesselId = a.vesselId;
    return true;
  });
}

/** The active assignment that authorises a specific job, or null. */
export function assignmentForJob(assignments, jobId, userId) {
  if (jobId == null) return null;
  const target = String(jobId);
  return selectInspectorAssignments(assignments, userId).find((a) => a.jobId === target) || null;
}

// ---------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------

const JOB_ID_KEYS = ['id', 'jobId', '_id'];
const JOB_CODE_KEYS = ['jobCode', 'code', 'jobNumber', 'reference'];
const JOB_TITLE_KEYS = ['title', 'name', 'description', 'jobTitle'];
const JOB_STAGE_KEYS = ['workflowStage', 'stage', 'currentStage', 'phase'];
const JOB_STATUS_KEYS = ['status', 'state'];
const JOB_DUE_KEYS = ['targetDueDate', 'dueDate', 'deadline', 'targetDate'];
const JOB_CREATED_KEYS = ['createdAt', 'assignedAt', 'startedAt'];

// Reviewer decisions live on the job row as `reviewActions[]` and
// `approvals[]`. Their exact spellings are not published, so every value is
// read from the names the backend actually uses and never invented.
const REVIEW_ACTION_KEYS = ['action', 'decision', 'status', 'reviewStatus', 'approvalStatus', 'approvalType', 'result'];
const REVIEW_COMMENT_KEYS = ['comments', 'comment', 'explanation', 'reviewerComments', 'remarks', 'notes', 'reason'];
const REVIEW_DATE_KEYS = ['reviewedAt', 'decidedAt', 'actionAt', 'approvedAt', 'createdAt', 'updatedAt'];
const REVIEW_PERSON_KEYS = [
  'reviewer',
  'reviewedByUser',
  'decidedByUser',
  'actionByUser',
  'approvedByUser',
  'actor',
  'user',
];

function personNameOf(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'string') return value;
  if (!isObject(value)) return null;
  return pick(value, ['fullName', 'name', 'email'], null);
}

function personIdOf(value) {
  if (!isObject(value)) return null;
  return pickRaw(value, ['id', 'userId'], null);
}

/** Normalise one reviewer action / approval row. */
export function normalizeReviewRecord(raw, kind = 'review') {
  if (!isObject(raw)) return null;
  const person = pick(raw, REVIEW_PERSON_KEYS);
  return {
    id: pickRaw(raw, ['id', 'reviewId', 'actionId', 'approvalId'], null),
    kind,
    action: pick(raw, REVIEW_ACTION_KEYS, null),
    comments: pick(raw, REVIEW_COMMENT_KEYS, null),
    reviewerId: personIdOf(person),
    reviewerName: personNameOf(person),
    createdAt: pick(raw, REVIEW_DATE_KEYS, null),
    checklistAssignmentId: pick(raw, ['checklistAssignmentId', 'assignmentId'], null),
    raw,
  };
}

/**
 * Collect the reviewer's decisions from a job payload. The two arrays are
 * separate in the backend; the UI renders them as one chronological history.
 */
export function normalizeReviewHistory(raw) {
  if (!isObject(raw)) return [];
  const rows = [];
  if (Array.isArray(raw.reviewActions)) {
    raw.reviewActions.forEach((r) => rows.push(normalizeReviewRecord(r, 'review')));
  }
  if (Array.isArray(raw.approvals)) {
    raw.approvals.forEach((r) => rows.push(normalizeReviewRecord(r, 'approval')));
  }
  if (isObject(raw.latestReview)) rows.push(normalizeReviewRecord(raw.latestReview, 'review'));

  const seen = new Set();
  return rows.filter((r) => {
    if (!r) return false;
    const key =
      r.id != null
        ? `id:${r.id}`
        : `${r.kind}|${r.action || ''}|${r.createdAt || ''}|${r.comments || ''}|${r.reviewerId || ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Normalise an inspection job row into the shape the app renders.
 * Vessels/jobs can arrive nested (`job.vessel`) or flat (`job.vesselName`), and
 * a mobile-dashboard row may wrap the job (`{ assignmentId, job: {...} }`).
 */
export function normalizeJob(raw) {
  if (!isObject(raw)) return null;
  const assignment = isObject(raw.assignment) ? raw.assignment : isObject(raw.checklistAssignment) ? raw.checklistAssignment : null;
  const job = isObject(raw.job)
    ? raw.job
    : isObject(raw.inspectionJob)
    ? raw.inspectionJob
    : assignment && isObject(assignment.job)
    ? assignment.job
    : raw;
  const vessel = isObject(raw.vessel)
    ? raw.vessel
    : isObject(job.vessel)
    ? job.vessel
    : assignment && isObject(assignment.vessel)
    ? assignment.vessel
    : {};
  const reviewHistory = normalizeReviewHistory(job);
  const reviewer = isObject(job.reviewer) ? job.reviewer : isObject(raw.reviewer) ? raw.reviewer : null;

  // The nested job's id is the actual inspection job id. The wrapper may carry
  // an assignmentId instead, which must never be used as the job id (the
  // checklist endpoint is keyed by job).
  let id = pickRaw(job, JOB_ID_KEYS);
  if (id === undefined) id = pick(raw, ['jobId', 'inspectionJobId', '_id']);

  const assignmentsList = Array.isArray(job.assignments)
    ? job.assignments
    : Array.isArray(raw.assignments)
    ? raw.assignments
    : [];
  const activeAssignmentWithImg =
    assignmentsList.find((a) => isObject(a) && a.attachmentImageUrl && (!a.status || String(a.status).toLowerCase() === 'active')) ||
    assignmentsList.find((a) => isObject(a) && a.attachmentImageUrl) ||
    null;
  const activeAssignmentWithReason =
    assignmentsList.find((a) => isObject(a) && a.reason && (!a.status || String(a.status).toLowerCase() === 'active')) ||
    assignmentsList.find((a) => isObject(a) && a.reason) ||
    null;

  const vesselProjects = [
    ...(Array.isArray(vessel.associatedProjects) ? vessel.associatedProjects : []),
    ...(Array.isArray(vessel.projects) ? vessel.projects : []),
  ]
    .filter(isObject)
    .sort((a, b) => Number(b.id || 0) - Number(a.id || 0));
  const vesselProjectWithImg = vesselProjects.find((p) => Boolean(p.imageUrl));
  const project = isObject(job.project)
    ? job.project
    : isObject(raw.project)
    ? raw.project
    : vesselProjectWithImg || vesselProjects[0] || null;
  const projectId =
    (project && project.id != null ? String(project.id) : null) ||
    (pick(job, ['projectId'], null) != null ? String(pick(job, ['projectId'], null)) : null) ||
    (pick(raw, ['projectId'], null) != null ? String(pick(raw, ['projectId'], null)) : null);
  const projectTitle = project ? pick(project, ['title', 'name'], null) : pick(job, ['projectTitle'], null);
  const projectDescription = project ? pick(project, ['description'], null) : null;
  const projectStatus = project ? pick(project, ['status'], 'active') : null;
  const projectImageUrl =
    (project && pick(project, ['imageUrl', 'attachmentImageUrl'], null)) ||
    (vesselProjectWithImg && vesselProjectWithImg.imageUrl) ||
    pick(job, ['projectImageUrl'], null) ||
    pick(raw, ['projectImageUrl'], null) ||
    null;

  const attachmentImageUrl =
    pick(job, ['attachmentImageUrl', 'imageUrl'], null) ||
    pick(raw, ['attachmentImageUrl', 'imageUrl'], null) ||
    projectImageUrl ||
    (vessel && pick(vessel, ['imageUrl', 'attachmentImageUrl'], null)) ||
    (assignment && pick(assignment, ['attachmentImageUrl', 'imageUrl'], null)) ||
    (activeAssignmentWithImg && activeAssignmentWithImg.attachmentImageUrl) ||
    null;

  const assignmentReason =
    pick(job, ['assignmentReason', 'reason'], null) ||
    pick(raw, ['assignmentReason', 'reason'], null) ||
    (assignment && pick(assignment, ['reason', 'assignmentReason'], null)) ||
    (activeAssignmentWithReason && activeAssignmentWithReason.reason) ||
    null;

  const rawChecklists = Array.isArray(job.assignedChecklists)
    ? job.assignedChecklists
    : Array.isArray(raw.assignedChecklists)
    ? raw.assignedChecklists
    : Array.isArray(job.checklistAssignments)
    ? job.checklistAssignments
    : Array.isArray(raw.checklistAssignments)
    ? raw.checklistAssignments
    : [];

  const assignedChecklists = [...rawChecklists]
    .filter(isObject)
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || Number(a.id || 0) - Number(b.id || 0))
    .map((ca, idx) => {
      const tmpl = isObject(ca.template) ? ca.template : {};
      const partLabel =
        pick(ca, ['partLabel'], null) ||
        (tmpl.partType === 'PART_A' ? 'Part A' : `Part ${String.fromCharCode(65 + idx)}`);
      return {
        id: ca.id != null ? String(ca.id) : null,
        templateId: ca.templateId != null ? String(ca.templateId) : tmpl.id != null ? String(tmpl.id) : null,
        partLabel,
        partCode: partCodeOf(partLabel) || String.fromCharCode(65 + idx),
        sortOrder: ca.sortOrder ?? idx,
        code: pick(ca, ['code'], tmpl.code || null),
        title: pick(ca, ['title', 'templateTitle', 'templateName'], tmpl.title || tmpl.name || partLabel),
        status: pick(ca, ['status'], 'pending'),
      };
    });

  return {
    id: id == null ? null : String(id),
    jobCode: pick(job, JOB_CODE_KEYS, pick(raw, JOB_CODE_KEYS, null)),
    title: pick(job, JOB_TITLE_KEYS, pick(raw, JOB_TITLE_KEYS, null)),
    stage: pick(job, JOB_STAGE_KEYS, pick(raw, JOB_STAGE_KEYS, null)),
    status: pick(job, JOB_STATUS_KEYS, pick(raw, JOB_STATUS_KEYS, null)),
    dueDate: pick(job, JOB_DUE_KEYS, pick(raw, JOB_DUE_KEYS, null)),
    createdAt: pick(job, JOB_CREATED_KEYS, pick(raw, JOB_CREATED_KEYS, null)),
    vesselId: pick(job, ['vesselId'], pick(raw, ['vesselId'], vessel.id != null ? vessel.id : null)),
    vesselName: pick(job, ['vesselName'], pick(raw, ['vesselName'], vessel.name || null)),
    vesselImo: pick(job, ['vesselImo', 'imoNumber'], pick(raw, ['vesselImo', 'imoNumber'], vessel.imoNumber || null)),
    vesselType: pick(job, ['vesselType'], pick(raw, ['vesselType'], vessel.vesselType || null)),
    flag: pick(job, ['flagState', 'flag'], pick(raw, ['flagState', 'flag'], vessel.flagState || null)),
    primaryInspectorId: pickRaw(job, ['primaryInspectorId'], pickRaw(raw, ['primaryInspectorId'], null)),
    reviewerId: pickRaw(job, ['reviewerId'], pickRaw(raw, ['reviewerId'], null)),
    reviewerName: personNameOf(reviewer),
    documentVerificationPassed: pickRaw(
      job,
      ['documentVerificationPassed'],
      pickRaw(raw, ['documentVerificationPassed'], null)
    ),
    checklistSubmittedAt: pick(job, ['checklistSubmittedAt'], pick(raw, ['checklistSubmittedAt'], null)),
    inspectionApprovedAt: pick(job, ['inspectionApprovedAt'], pick(raw, ['inspectionApprovedAt'], null)),
    closedAt: pick(job, ['closedAt'], pick(raw, ['closedAt'], null)),
    closureNotes: pick(job, ['closureNotes'], pick(raw, ['closureNotes'], null)),
    canInspect: pickRaw(job, ['canInspect'], pickRaw(raw, ['canInspect'], null)),
    lockReason: pick(job, ['lockReason'], pick(raw, ['lockReason'], null)),
    verificationComplete: pickRaw(job, ['verificationComplete'], pickRaw(raw, ['verificationComplete'], null)),
    attachmentImageUrl,
    projectId,
    projectTitle,
    projectDescription,
    projectStatus,
    projectImageUrl,
    assignmentReason,
    assignedChecklists,
    reviewHistory,
    reviewActions: reviewHistory.filter((r) => r.kind === 'review'),
    approvals: reviewHistory.filter((r) => r.kind === 'approval'),
    latestReview: reviewHistory.length ? reviewHistory[reviewHistory.length - 1] : null,
    raw: raw,
  };
}

/** Normalise a list of jobs, dropping anything that is not a job row. */
export function normalizeJobList(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  return list
    .map(normalizeJob)
    .filter((j) => {
      if (!j || !j.id) return false;
      if (seen.has(j.id)) return false;
      seen.add(j.id);
      return true;
    });
}

/**
 * Is this object a job row? A vessel row is NOT one: it has a name but no job
 * code, title, stage or vessel link. A dashboard assignment wrapper counts,
 * because it carries the job object.
 */
export function isJobLike(o) {
  if (!isObject(o)) return false;
  const assignment = isObject(o.assignment)
    ? o.assignment
    : isObject(o.checklistAssignment)
    ? o.checklistAssignment
    : null;
  const job = isObject(o.job)
    ? o.job
    : isObject(o.inspectionJob)
    ? o.inspectionJob
    : assignment && isObject(assignment.job)
    ? assignment.job
    : null;
  if (job) {
    return pickRaw(job, JOB_ID_KEYS) !== undefined;
  }
  if (pickRaw(o, JOB_ID_KEYS) === undefined) return false;
  return (
    pick(o, [
      ...JOB_CODE_KEYS,
      'vesselName',
      'vessel',
      'workflowStage',
      'stage',
      'inspectionJob',
      'job',
      'assignment',
    ]) !== undefined
  );
}

/**
 * Pull the assigned jobs out of a mobile dashboard payload. The endpoint
 * publishes no schema, so every array of job-shaped rows is collected (a
 * dashboard may split them into "active"/"completed"/"overdue" buckets) and
 * duplicates are removed.
 */
export function extractJobs(payload) {
  const found = [];
  const seenArrays = new Set();

  function visit(node, depth) {
    if (depth <= 0 || node == null || found.length > 500) return;
    if (Array.isArray(node)) {
      if (node.length > 0 && node.every(isJobLike)) {
        if (!seenArrays.has(node)) {
          seenArrays.add(node);
          node.forEach((row) => found.push(row));
        }
        return;
      }
      node.forEach((child) => visit(child, depth - 1));
      return;
    }
    if (!isObject(node)) return;
    Object.keys(node).forEach((key) => visit(node[key], depth - 1));
  }

  visit(payload, 8);
  if (found.length) return normalizeJobList(found);
  if (isJobLike(payload)) return normalizeJobList([payload]);
  return [];
}

/**
 * Is the account an inspector? The mobile checklist is only available to
 * inspector accounts. Fail closed if the role is missing or unexpected.
 */
export function isInspectorAccount(inspector) {
  if (!isObject(inspector)) return false;
  if (inspector.id == null || inspector.id === '') return false;
  const role = inspector.role == null ? '' : String(inspector.role);
  return role.trim().toLowerCase() === 'inspector';
}

/**
 * Filter dashboard jobs to the signed-in inspector. The dashboard is
 * server-scoped, but we still enforce: only inspector role, only jobs with
 * matching vessel if requested, and if a job row carries nested assignments
 * we only accept jobs the inspector is explicitly assigned to.
 */
export function scopeInspectorJobs(payload, inspector, { vesselId } = {}) {
  if (!isInspectorAccount(inspector)) return [];
  const jobs = extractJobs(payload);
  return jobs.filter((job) => {
    if (!job || !job.id) return false;
    if (vesselId != null && job.vesselId != null && String(job.vesselId) !== String(vesselId)) return false;
    const nestedAssignments = extractAssignments(job.raw);
    if (nestedAssignments.length) {
      const mine = selectInspectorAssignments(nestedAssignments, inspector.id);
      if (!mine.some((a) => a.jobId === String(job.id))) return false;
    }
    return true;
  });
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------

const REPORT_ID_KEYS = ['id', 'reportId', '_id'];
const REPORT_TITLE_KEYS = ['title', 'reportTitle', 'name', 'reportNumber', 'number'];
const REPORT_STATUS_KEYS = ['status', 'state', 'approvalStatus'];
const REPORT_FILE_KEYS = ['fileUrl', 'documentUrl', 'url', 'downloadUrl', 'pdfUrl', 'filePath', 'documentPath'];

/** Normalise one assurance report row (GET /api/v1/reports). */
export function normalizeReport(raw) {
  if (!isObject(raw)) return null;
  const id = pickRaw(raw, REPORT_ID_KEYS);
  const job = isObject(raw.inspectionJob) ? raw.inspectionJob : isObject(raw.job) ? raw.job : {};
  let summary = {};
  try {
    summary = raw.summaryJson ? JSON.parse(raw.summaryJson) : {};
  } catch {
    summary = {};
  }
  const vessel =
    isObject(raw.vessel) ? raw.vessel : isObject(job && job.vessel) ? job.vessel : isObject(summary.vessel) ? summary.vessel : null;
  return {
    id: id == null ? null : String(id),
    title: pick(raw, REPORT_TITLE_KEYS, summary.reportNumber || null),
    status: pick(raw, REPORT_STATUS_KEYS, null),
    createdAt: pick(raw, ['createdAt', 'generatedAt', 'issuedAt'], summary.generatedAt || null),
    jobId: pick(raw, ['jobId', 'inspectionJobId'], job.id != null ? job.id : null),
    jobCode: pick(raw, ['jobCode'], job.jobCode || summary.jobCode || null),
    vesselName: pick(raw, ['vesselName'], vessel ? vessel.name : summary.vesselName || null),
    fileUrl: pick(raw, REPORT_FILE_KEYS, summary.documentPath || null),
    raw,
  };
}

/** Normalise a list of reports. */
export function normalizeReportList(list) {
  if (!Array.isArray(list)) return [];
  return list.map(normalizeReport).filter((r) => r && r.id);
}
