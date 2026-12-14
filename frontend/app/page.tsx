import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, CalendarDays, Check, ChevronDown, CircleDollarSign, HeartPulse, Mail, Package, PawPrint, Scissors, ShoppingBag, UsersRound } from "lucide-react";
import { ProductBrand } from "@/components/brand/product-brand";
import { LEGAL_LINKS } from "@/components/brand/legal-links";
import { OperationPreview } from "@/components/marketing/operation-preview";
import { PLANS, PLAN_ACTIVATION_NOTE, PLAN_COMPARISON, PLAN_PRICE_NOTE, PLAN_SCOPE_NOTE } from "@/lib/plan-catalog";
import { PRODUCT_DESCRIPTION } from "@/lib/product-brand";
import styles from "./landing.module.css";

export const metadata: Metadata = {
  title: "Huella Nex | Peluquerías, pet shops, centros y clínicas veterinarias",
  description: PRODUCT_DESCRIPTION,
};

const modules = [
  { icon: CalendarDays, title: "Agenda y atención", description: "Organiza las citas y asigna a cada atención un profesional. Sigue la atención desde la llegada hasta su finalización." },
  { icon: PawPrint, title: "Clientes y mascotas", description: "Encuentra contactos, datos de cada mascota, visitas y preferencias de atención en su ficha." },
  { icon: ShoppingBag, title: "Punto de venta", description: "Cobra servicios y productos en una sola venta. Registra efectivo, transferencia o un pago combinado." },
  { icon: Package, title: "Inventario", description: "Controla existencias, entradas, ventas y consumos para saber qué tienes y qué necesitas reponer. Se habilita con Pet shop." },
  { icon: UsersRound, title: "Equipo y comisiones", description: "Configura el porcentaje de cada profesional y cuáles servicios se reparten o quedan para el negocio." },
  { icon: CircleDollarSign, title: "Caja y reportes", description: "Revisa ingresos, gastos y comisiones. Registra la base de efectivo y guarda el cierre de la jornada." },
];
const sectors = [
  { icon: Scissors, name: "Peluquerías caninas y felinas", description: "Registra cada servicio desde la recepción de la mascota hasta la entrega y el cobro.", features: ["Citas y seguimiento de las atenciones", "Tarifas de peluquería y traslado", "Comisiones por profesional y servicio"], tone: styles.grooming },
  { icon: ShoppingBag, name: "Pet shops", description: "Vende en mostrador, descuenta existencias al cobrar y concilia la caja al final del día.", features: ["Venta de productos sin cita", "Stock, entradas y reposición", "Pagos combinados y cierre de caja"], tone: styles.retail },
  { icon: HeartPulse, name: "Centros veterinarios", description: "Agenda consultas, registra la atención e historial de cada paciente y cobra los servicios.", features: ["Consulta y vacunación", "Registros de atención por mascota", "Inventario al habilitar Pet shop"], tone: styles.vet },
  { icon: UsersRound, name: "Clínicas veterinarias", description: "Coordina consultas ambulatorias, accesos del equipo y cobros. Si tu equipo atiende citas simultáneas en una misma área, revisemos cómo encaja la agenda actual.", features: ["Funciones según el rol del equipo", "Registros clínicos por atención", "Hospitalización fuera del alcance actual"], tone: styles.clinic },
];
const questions = [
  { question: "¿Me sirve si mi negocio solo es una peluquería o un pet shop?", answer: "Sí. Huella Nex permite configurar el negocio según su actividad. Una peluquería puede concentrarse en sus citas, atenciones y comisiones; un pet shop, en ventas e inventario. También puedes combinar actividades en un mismo establecimiento." },
  { question: "¿Necesito conectar WhatsApp o usar inteligencia artificial?", answer: "No. Puedes trabajar con el dashboard y registrar directamente citas, clientes, ventas y pagos. Las integraciones de WhatsApp e IA se revisan por separado, según su disponibilidad y las condiciones de activación." },
  { question: "¿Puedo registrar una parte en efectivo y otra por transferencia?", answer: "Sí. Puedes dividir el pago entre ambos métodos y conservar el desglose en el cobro, para revisar cómo se recibió el dinero." },
  { question: "¿Cómo funcionan las comisiones?", answer: "Puedes configurar el porcentaje del profesional y señalar qué servicios participan en el reparto. El domicilio y los productos se distinguen de los servicios comisionables para calcular la parte correspondiente." },
  { question: "¿Tengo que pagar para crear mi cuenta?", answer: "Crear tu cuenta abre un acceso de evaluación sin cobro. Antes de contratar, verifica el importe final en Facturación." },
  { question: "¿El comprobante del punto de venta es una factura electrónica?", answer: "El comprobante registra el cobro de la operación. No sustituye una factura electrónica ni su emisión a través de la DIAN o de un proveedor autorizado." },
];

function Brand() {
  return <Link href="/" className={styles.brand} aria-label="Huella Nex, inicio"><ProductBrand size="md" /></Link>;
}

function RegisterLink({ className, showArrow = true }: { className: string; showArrow?: boolean }) {
  return <Link href="/onboarding" className={className}>Registrarse{showArrow && <ArrowRight size={18} aria-hidden="true" />}</Link>;
}

export default function LandingPage() {
  return (
    <div className={styles.page}>
      <a href="#contenido" className={styles.skipLink}>Saltar al contenido</a>
      <header className={styles.header}><div className={styles.headerInner}>
        <Brand />
        <nav className={styles.desktopNav} aria-label="Navegación principal"><a href="#sectores">Para tu negocio</a><a href="#planes">Ver planes y precios</a><Link href="/soporte">Soporte y salida de datos</Link></nav>
        <nav className={styles.headerActions} aria-label="Acceso a Huella Nex">
          <Link href="/login" className={styles.loginLink}>Ingresar</Link>
          <RegisterLink className={styles.headerCta} showArrow={false} />
        </nav>
      </div></header>
      <main id="contenido">
        <section className={styles.hero} aria-labelledby="hero-title"><div className={styles.heroInner}>
          <div className={styles.heroCopy}>
            <p className={styles.kicker}><PawPrint size={17} aria-hidden="true" /> Gestión para negocios de mascotas</p>
            <h1 id="hero-title">Tu negocio de mascotas.<br />Todo bajo control.</h1>
            <p className={styles.heroDescription}>Organiza tus citas, lleva el historial de cada mascota y controla los cobros y la caja. Si vendes productos, también puedes gestionar tu inventario.</p>
            <div className={styles.heroActions}>
              <RegisterLink className={styles.primaryButton} />
              <a href="#planes" className={styles.textButton}>Ver planes y precios</a>
            </div>
            <div className={styles.heroAudiences}><span>Peluquerías</span><span>Pet shops</span><span>Centros veterinarios</span><span>Clínicas veterinarias</span></div>
          </div>
          <OperationPreview />
        </div></section>
        <div className={styles.introBand}><div className={styles.sectionInner}><PawPrint size={25} aria-hidden="true" /><p>Nació de una necesidad real.<br /><strong>Hoy acompaña la operación diaria de un centro veterinario.</strong></p><a href="#como-funciona">Conoce cómo funciona <ArrowRight size={17} aria-hidden="true" /></a></div></div>
        <section id="plataforma" className={styles.platform} aria-labelledby="platform-title"><div className={styles.sectionInner}>
          <div className={styles.sectionHeading}><h2 id="platform-title">Todo lo que pasa en tu negocio tiene su lugar.</h2><p>De la agenda al cierre de caja, trabaja con la misma información. Menos búsquedas, más claridad para tu equipo.</p></div>
          <div className={styles.moduleGrid}>{modules.map(({ icon: Icon, title, description }) => <article className={styles.module} key={title}><span className={styles.moduleIcon}><Icon size={23} strokeWidth={1.7} aria-hidden="true" /></span><div><h3>{title}</h3><p>{description}</p></div></article>)}</div>
        </div></section>
        <section id="sectores" className={styles.sectors} aria-labelledby="sectors-title"><div className={styles.sectionInner}>
          <div className={styles.sectionHeading}><h2 id="sectors-title">Un mismo propósito.<br />Tu forma de trabajar.</h2><p>No todos los negocios atienden igual. Configura los servicios, horarios y equipo que necesita el tuyo.</p></div>
          <div className={styles.sectorGrid}>{sectors.map(({ icon: Icon, name, description, features, tone }) => <article className={`${styles.sector} ${tone}`} key={name}><Icon size={33} strokeWidth={1.6} aria-hidden="true" /><h3>{name}</h3><p>{description}</p><ul>{features.map(feature => <li key={feature}><Check size={16} aria-hidden="true" />{feature}</li>)}</ul></article>)}</div>
        </div></section>
        <section id="planes" className={styles.plans} aria-labelledby="plans-title"><div className={styles.sectionInner}>
          <div className={styles.sectionHeading}>
            <h2 id="plans-title">Planes y precios</h2>
            <p>{PLAN_PRICE_NOTE} Crear una cuenta de evaluación no genera un cobro.</p>
          </div>
          <ul className={styles.planGrid} role="list">
            {PLANS.map(plan => <li className={styles.plan} key={plan.id}>
              <h3>{plan.name}</h3>
              <p className={styles.planPrice}>{plan.price}{plan.period === "mes" && <span> COP/mes</span>}</p>
              <p>{plan.description}</p>
              {plan.pending?.map(item => <p key={item}>{item} al habilitar la IA.</p>)}
            </li>)}
          </ul>
          <div className={styles.planNotes}>
            <p>{PLAN_COMPARISON} {PLAN_SCOPE_NOTE}</p>
            <p>{PLAN_ACTIVATION_NOTE} WhatsApp es opcional, requiere habilitación y sus cargos se pagan directamente a Meta.</p>
            <Link href="/soporte" className={styles.textButton}>Soporte y salida de datos</Link>
          </div>
        </div></section>
        <section id="como-funciona" className={styles.how} aria-labelledby="how-title"><div className={styles.sectionInner}>
          <div className={styles.howHeading}><p className={styles.sectionLabel}>Una jornada con Huella Nex</p><h2 id="how-title">Desde el primer saludo<br />hasta el cierre del día.</h2></div>
          <ol className={styles.steps}>
            <li><span className={styles.stepNumber}>1</span><h3>Prepara tu jornada</h3><p>Consulta la agenda, los servicios y quién los atenderá. En mostrador, encuentra el producto que vas a vender.</p></li>
            <li><span className={styles.stepNumber}>2</span><h3>Registra lo que sucede</h3><p>Actualiza la atención, agrega productos y registra los consumos que correspondan.</p></li>
            <li><span className={styles.stepNumber}>3</span><h3>Cobra con claridad</h3><p>Revisa servicios y adicionales. Confirma cuánto se pagó y cómo recibiste el dinero.</p></li>
            <li><span className={styles.stepNumber}>4</span><h3>Cierra las cuentas</h3><p>Consulta ingresos, gastos y comisiones. Guarda el cierre y el efectivo que dejas como base.</p></li>
          </ol>
        </div></section>
        <section id="preguntas" className={styles.faq} aria-labelledby="faq-title"><div className={styles.faqInner}>
          <div><p className={styles.sectionLabel}>Antes de empezar</p><h2 id="faq-title">Resolvamos tus dudas.</h2><p className={styles.faqIntro}>Conoce a quién escribir, cómo recuperar el acceso y cómo pedir una copia de los datos de tu negocio.</p><Link href="/soporte" className={styles.emailLink}><Mail size={18} aria-hidden="true" /> Soporte y salida de datos</Link></div>
          <div className={styles.questions}>{questions.map(({ question, answer }) => <details className={styles.question} key={question}><summary>{question}<ChevronDown size={19} aria-hidden="true" /></summary><p>{answer}</p></details>)}</div>
        </div></section>
        <section className={styles.finalCta} aria-labelledby="contact-title"><div className={styles.finalInner}>
          <div><h2 id="contact-title">Abre el espacio de tu negocio</h2><p>Elige tu actividad y configura los servicios y horarios con los que trabajas. Crear tu cuenta no genera un cobro.</p></div>
          <div className={styles.finalActions}><RegisterLink className={styles.lightButton} /></div>
        </div></section>
      </main>
      <footer className={styles.footer}><div className={styles.footerInner}><div><Brand /><p>Gestión para quienes cuidan mascotas.</p></div><nav aria-label="Enlaces del pie de página"><a href="#plataforma">La plataforma</a><a href="#sectores">Para tu negocio</a><Link href="/login">Ingresar</Link><Link href="/onboarding">Registrarse</Link><Link href="/soporte">Soporte y salida de datos</Link>{LEGAL_LINKS.map(({ href, label }) => <Link key={href} href={href}>{label}</Link>)}</nav><small>© {new Date().getFullYear()} Huella Nex</small></div></footer>
    </div>
  );
}
