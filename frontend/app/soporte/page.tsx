import type { Metadata } from "next";
import Link from "next/link";
import { ProductBrand } from "@/components/brand/product-brand";
import { PRODUCT_SUPPORT_EMAIL } from "@/lib/product-brand";

export const metadata: Metadata = {
  title: "Soporte y salida de datos | Huella Nex",
  description: "Cómo pedir ayuda, recuperar el acceso o solicitar una copia de los datos de tu establecimiento.",
};

const supportHref = "mailto:" + PRODUCT_SUPPORT_EMAIL;
const handoverHref = supportHref + "?subject=" + encodeURIComponent("Solicitud de copia de datos de Huella Nex");
const textLink = "font-medium text-primary underline underline-offset-4";

export default function SupportPage() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border">
        <div className="mx-auto max-w-3xl px-5 py-4 sm:px-8">
          <Link href="/" aria-label="Huella Nex, inicio" className="inline-flex min-h-11 items-center"><ProductBrand size="md" /></Link>
        </div>
      </header>
      <main className="mx-auto max-w-3xl space-y-8 px-5 py-10 leading-relaxed sm:px-8">
        <h1 className="text-3xl font-semibold">Soporte y salida de datos</h1>
        <section className="space-y-3">
          <h2 className="text-xl font-semibold">Pide ayuda o recupera el acceso</h2>
          <p>Escribe al equipo de Huella Nex con el nombre de tu establecimiento y qué necesitas resolver. Si perdiste el acceso, contacta al administrador de tu negocio. Si administras el negocio y perdiste el acceso, escríbenos para verificar tu autorización y ayudarte a recuperarlo.</p>
          <p>En la evaluación asistida acordamos la franja de soporte y el objetivo de respuesta antes de usar datos reales. Usa el correo asociado a tu cuenta cuando puedas y evita adjuntar contraseñas, códigos o datos de clientes.</p>
          <a className={"inline-flex min-h-11 items-center break-all " + textLink} href={supportHref}>Escribir a {PRODUCT_SUPPORT_EMAIL}</a>
        </section>
        <section className="space-y-3">
          <h2 className="text-xl font-semibold">Solicita una copia de los datos de tu negocio</h2>
          <ol className="list-decimal space-y-2 pl-6">
            <li>Solicita la copia por correo como representante autorizado de tu establecimiento.</li>
            <li>Una vez verificada tu identidad y autorización, acordamos qué registros entregar, la fecha de corte y un medio de entrega privado.</li>
            <li>El equipo prepara los datos acordados en formato JSON y un manifiesto del contenido. Si necesitas archivos de otros proveedores, indícalo para revisar su entrega por separado.</li>
          </ol>
          <p>La entrega es asistida y se prepara según el alcance y la conservación acordados. Puedes iniciar la solicitud por correo aunque tu acceso operativo esté suspendido. La cancelación del plan y las solicitudes de eliminación se tramitan por separado.</p>
          <a className={"inline-flex min-h-11 items-center " + textLink} href={handoverHref}>Solicitar copia de datos</a>
          <p>Para pedir la supresión de información personal consulta el <Link className={textLink} href="/eliminacion-de-datos">procedimiento de eliminación de datos</Link>.</p>
        </section>
      </main>
    </div>
  );
}
