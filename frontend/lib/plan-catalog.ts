export type PlanId = "free" | "basic" | "pro" | "custom";

export type Plan = {
  id: PlanId;
  name: string;
  price: string;
  period: string;
  description: string;
  features: string[];
  /** Capacidades sujetas a habilitación, sin marca de incluido. */
  pending?: string[];
  highlight?: boolean;
};

const OPERATIONAL_FEATURES = [
  "Gestión operativa de un establecimiento",
  "Agenda, clientes y mascotas según módulos habilitados",
  "Equipo con roles y permisos",
  "Caja y comprobantes operativos",
  "Inventario al habilitar el módulo Pet shop",
];
// Diferencia entre planes: créditos del agente de IA (decisión del 23/11/2026,
// sobre la base aceptada el 29/10/2026, ADR 033). El equipo de plataforma los
// asigna al habilitar la IA del negocio.
const AI_CREDITS = { free: "100 créditos de IA de prueba, una sola vez", basic: "1.000 créditos de IA al mes", pro: "3.000 créditos de IA al mes" } as const;

export const PLAN_PRICE_NOTE = "Precios de referencia en COP, pendientes de confirmación comercial.";
export const PLAN_COMPARISON = "Básico y Pro incluyen las mismas funciones operativas y se diferencian por los créditos mensuales del agente de IA.";
export const PLAN_ACTIVATION_NOTE = "Los créditos se aplican cuando el equipo de Huella Nex habilita la IA de tu negocio. Cambiar de plan no activa la IA.";
export const PLAN_SCOPE_NOTE = "Cada suscripción corresponde a un establecimiento. Las funciones dependen de los módulos y de los permisos. El inventario se habilita con el módulo Pet shop.";

export const PLANS: Plan[] = [
  {
    id: "free",
    name: "Evaluación",
    price: "$0",
    period: "evaluación",
    description: "Prueba el panel sin contratar una suscripción.",
    features: [
      "Acceso de evaluación al dashboard según habilitación",
      "Gestión operativa según módulos y permisos",
    ],
    pending: [AI_CREDITS.free],
  },
  {
    id: "basic",
    name: "Básico",
    price: "$49.000",
    period: "mes",
    description: "Operación diaria según tus módulos y permisos.",
    highlight: true,
    features: OPERATIONAL_FEATURES,
    pending: [AI_CREDITS.basic],
  },
  {
    id: "pro",
    name: "Pro",
    price: "$89.000",
    period: "mes",
    description: "Las mismas funciones operativas que Básico.",
    features: OPERATIONAL_FEATURES,
    pending: [AI_CREDITS.pro],
  },
  {
    id: "custom",
    name: "Personalizado",
    price: "A convenir",
    period: "cotización",
    description: "Alcance y precio mediante una cotización previa.",
    features: [
      "Alcance acordado según las necesidades de tu negocio",
      "Propuesta y condiciones antes de contratar",
      "Precio definido mediante cotización",
    ],
  },
];

export function getPlan(value: unknown): Plan | undefined {
  return PLANS.find(plan => plan.id === value);
}

export function planDetailsHref(plan: PlanId) {
  return "/dashboard/billing#plan-" + plan;
}
