import {
  Category,
  CenterRepresentation,
  Ecomap,
  EcomapState,
  Template,
  StandardRelationshipType,
  createConnection,
  createEmptyDocument,
  createId,
  createSystemNode,
  nowIso,
  timestamps,
} from "./model";

const categorySeed: Array<[
  string,
  string,
  Category["schematexCategory"],
  string,
  Category["visualStyle"],
  string,
]> = [
  ["family", "Familia", "family", "⌂", "solid", "#FF3B30"], // Red
  ["extended_family", "Familia extensa", "family", "⌁", "outline", "#FF9500"], // Orange
  ["friends_peers", "Amistades / pares", "friends", "◌", "outline", "#34C759"], // Green
  ["education", "Educación", "education", "□", "solid", "#007AFF"], // Blue
  ["work", "Trabajo", "work", "▤", "solid", "#5856D6"], // Indigo
  ["health", "Salud", "health", "＋", "solid", "#FF2D55"], // Pink
  ["mental_health", "Salud mental", "mental-health", "◉", "outline", "#AF52DE"], // Purple
  ["substance_treatment", "Consumo / tratamiento", "substance", "◍", "hatched", "#A2845E"], // Brown
  ["housing", "Vivienda", "government", "⌂", "solid", "#8E8E93"], // Gray
  ["food", "Alimentación", "community", "◒", "outline", "#30B0C7"], // Teal
  ["transport", "Transporte", "government", "⇢", "outline", "#32ADE6"], // Cyan
  ["finance", "Ingresos / finanzas", "financial", "$", "solid", "#00C7BE"], // Mint
  ["government", "Gobierno / servicios públicos", "government", "▦", "solid", "#5856D6"], // Indigo
  ["justice", "Justicia", "legal", "§", "hatched", "#AF52DE"], // Purple
  ["religion", "Religión / espiritualidad", "religion", "✦", "outline", "#FFCC00"], // Yellow
  ["recreation", "Recreación", "recreation", "✳", "outline", "#34C759"], // Green
  ["community", "Comunidad", "community", "✧", "solid", "#007AFF"], // Blue
  ["culture", "Cultura", "cultural", "◈", "outline", "#FF9500"], // Orange
  ["care", "Cuidados", "health", "♡", "solid", "#FF2D55"], // Pink
  ["organizations", "Organizaciones", "community", "▣", "solid", "#32ADE6"], // Cyan
  ["other", "Otro", "other", "•", "outline", "#8E8E93"], // Gray
];

export function createDefaultCategories(workspaceId: string): Category[] {
  const now = nowIso();
  return categorySeed.map(([key, label, schematexCategory, icon, visualStyle, accent], index) => ({
    ...timestamps(createId(), now),
    workspaceId,
    key,
    label,
    schematexCategory,
    icon,
    visualStyle,
    accent,
    hidden: false,
    orderIndex: index,
  }));
}

function templateState(
  workspaceId: string,
  centerLabel: string,
  representation: CenterRepresentation,
  systems: Array<{ label: string; categoryKey: string; relationship: StandardRelationshipType; flow: "toward_center" | "away_from_center" | "mutual" | "none"; note?: string }>,
  categories: Category[],
): EcomapState {
  const document = createEmptyDocument(workspaceId, "Plantilla", representation);
  document.center.label = centerLabel;
  if (centerLabel === "Carlos") {
    document.center.description = "Adolescente, 15 años. Vive con madre y hermana. Asiste a liceo. Interés en deporte.";
  }
  document.systems = systems.map((system, index) => {
    const category = categories.find((item) => item.key === system.categoryKey) ?? categories[0];
    if (!category) throw new Error("No hay categorías disponibles para crear la plantilla.");
    const node = createSystemNode(document.id, category.id, system.label, index);
    node.description = system.note ?? "";
    node.notes = system.note ?? "";
    return node;
  });
  document.connections = document.systems.map((node, index) => {
    const connection = createConnection(document.id, document.center.id, node.id);
    connection.relationshipType = systems[index].relationship;
    connection.energyFlow = systems[index].flow;
    return connection;
  });
  return {
    center: document.center,
    systems: document.systems,
    connections: document.connections,
    notes: [],
  };
}

export function createBuiltInTemplates(workspaceId: string, categories: Category[]): Template[] {
  const definitions: Array<{
    name: string;
    description: string;
    centerLabel: string;
    representation: CenterRepresentation;
    systems: Parameters<typeof templateState>[3];
  }> = [
    {
      name: "Familia Torres",
      description: "Ecomapa sociofamiliar completo con red de apoyo, estresores y recursos comunitarios.",
      centerLabel: "Carlos",
      representation: "single_person",
      systems: [
        { label: "Madre (Ana)", categoryKey: "family", relationship: "strong", flow: "mutual", note: "Apoyo emocional y cuidado constante" },
        { label: "Padre (Luis)", categoryKey: "family", relationship: "conflictual", flow: "away_from_center", note: "Relación distante y conflictiva" },
        { label: "Hermana (Sofia)", categoryKey: "family", relationship: "weak", flow: "none", note: "Vínculo débil, poca comunicación" },
        { label: "Escuela (Liceo Central)", categoryKey: "education", relationship: "strong", flow: "toward_center", note: "Apoyo académico y orientación" },
        { label: "Salud (CESFAM)", categoryKey: "health", relationship: "strong", flow: "toward_center", note: "Acompañamiento en programa adolescente" },
        { label: "Amigos (Red social)", categoryKey: "friends_peers", relationship: "moderate", flow: "none", note: "Vínculo ocasional de pares" },
        { label: "Comunidad (Barrio)", categoryKey: "community", relationship: "moderate", flow: "away_from_center", note: "Participación en actividades vecinales" },
        { label: "Deporte (Club local)", categoryKey: "recreation", relationship: "strong", flow: "mutual", note: "Espacio protector y recreativo" },
      ],
    },
    {
      name: "Persona individual",
      description: "Un punto de partida sobrio para mapear apoyos y tensiones personales.",
      centerLabel: "Persona central",
      representation: "single_person",
      systems: [
        { label: "Persona de apoyo", categoryKey: "friends_peers", relationship: "strong", flow: "mutual" },
        { label: "Centro de salud", categoryKey: "health", relationship: "moderate", flow: "toward_center" },
        { label: "Trabajo o estudio", categoryKey: "work", relationship: "weak", flow: "away_from_center" },
      ],
    },
    {
      name: "Familia",
      description: "Unidad familiar con familia extensa, educación y comunidad.",
      centerLabel: "Unidad familiar",
      representation: "family_unit",
      systems: [
        { label: "Familia extensa", categoryKey: "extended_family", relationship: "strong", flow: "mutual" },
        { label: "Escuela", categoryKey: "education", relationship: "moderate", flow: "toward_center" },
        { label: "Comunidad cercana", categoryKey: "community", relationship: "weak", flow: "none" },
      ],
    },
    {
      name: "Adolescente y redes",
      description: "Redes cotidianas ficticias para una lectura ecológica inicial.",
      centerLabel: "Adolescente",
      representation: "single_person",
      systems: [
        { label: "Pares", categoryKey: "friends_peers", relationship: "strong", flow: "mutual" },
        { label: "Liceo", categoryKey: "education", relationship: "stressful", flow: "away_from_center" },
        { label: "Taller comunitario", categoryKey: "recreation", relationship: "moderate", flow: "toward_center" },
      ],
    },
    {
      name: "Persona mayor",
      description: "Sistemas de apoyo, cuidados, salud y transporte.",
      centerLabel: "Persona mayor",
      representation: "single_person",
      systems: [
        { label: "Red de cuidados", categoryKey: "care", relationship: "strong", flow: "toward_center" },
        { label: "Centro de salud", categoryKey: "health", relationship: "moderate", flow: "toward_center" },
        { label: "Transporte local", categoryKey: "transport", relationship: "weak", flow: "away_from_center" },
      ],
    },
    {
      name: "Red comunitaria",
      description: "Mapa de apoyos colectivos y organizaciones del territorio.",
      centerLabel: "Red comunitaria",
      representation: "family_unit",
      systems: [
        { label: "Organización barrial", categoryKey: "organizations", relationship: "strong", flow: "mutual" },
        { label: "Municipio", categoryKey: "government", relationship: "moderate", flow: "toward_center" },
        { label: "Espacio cultural", categoryKey: "culture", relationship: "strong", flow: "mutual" },
      ],
    },
    {
      name: "Ingreso a intervención",
      description: "Base de trabajo para registrar apoyos, servicios y fuentes.",
      centerLabel: "Persona o familia",
      representation: "family_unit",
      systems: [
        { label: "Equipo profesional", categoryKey: "organizations", relationship: "moderate", flow: "toward_center" },
        { label: "Vivienda", categoryKey: "housing", relationship: "stressful", flow: "away_from_center" },
        { label: "Ingresos", categoryKey: "finance", relationship: "weak", flow: "toward_center" },
      ],
    },
  ];

  return definitions.map((definition) => ({
    ...timestamps(),
    workspaceId,
    name: definition.name,
    description: definition.description,
    kind: "built_in",
    state: templateState(
      workspaceId,
      definition.centerLabel,
      definition.representation,
      definition.systems,
      categories,
    ),
  }));
}

/** Duplicate a state without retaining references to its original entities. */
export function documentFromState(state: EcomapState, workspaceId: string, title: string): Ecomap {
  const document = createEmptyDocument(workspaceId, title, state.center.representation);
  const sourceDocumentId = state.center.ecomapId;
  const systemIds = new Map<string, string>();
  const connectionIds = new Map<string, string>();
  const requireId = (ids: Map<string, string>, id: string): string => {
    const mapped = ids.get(id);
    if (!mapped) throw new Error("El estado contiene una referencia inexistente.");
    return mapped;
  };
  const mapNode = (id: string) => id === state.center.id ? document.center.id : requireId(systemIds, id);
  const entity = () => ({ id: createId(), ecomapId: document.id, createdAt: document.createdAt, updatedAt: document.updatedAt });
  document.center = { ...structuredClone(state.center), ...entity(), id: document.center.id };
  document.systems = state.systems.map((source, index) => {
    if (systemIds.has(source.id)) throw new Error("Identificador de sistema duplicado.");
    const target = { ...structuredClone(source), ...entity(), orderIndex: index };
    systemIds.set(source.id, target.id);
    return target;
  });
  document.connections = state.connections.map(source => {
    if (connectionIds.has(source.id)) throw new Error("Identificador de vínculo duplicado.");
    const target = { ...structuredClone(source), ...entity(), sourceNodeId: mapNode(source.sourceNodeId), targetNodeId: mapNode(source.targetNodeId) };
    connectionIds.set(source.id, target.id);
    return target;
  });
  document.notes = state.notes.map(source => {
    let targetId: string;
    switch (source.targetKind) {
      case "ecomap":
        if (source.targetId !== sourceDocumentId) throw new Error("Referencia de documento inválida.");
        targetId = document.id; break;
      case "center":
        if (source.targetId !== state.center.id) throw new Error("Referencia de centro inválida.");
        targetId = document.center.id; break;
      case "system": targetId = requireId(systemIds, source.targetId); break;
      case "connection": targetId = requireId(connectionIds, source.targetId); break;
      default: throw new Error("Tipo de nota inválido.");
    }
    return { ...structuredClone(source), ...entity(), targetId };
  });
  return document;
}

export function documentFromTemplate(template: Template, workspaceId: string): Ecomap {
  return documentFromState(template.state, workspaceId, template.name);
}
