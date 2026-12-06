export const SUNDAY_FORTUNES = [
  "Descansar también es parte de hacer las cosas bien.",
  "Hoy tu único pendiente puede ser disfrutar el momento.",
  "La pausa de hoy le dará aire a todo lo que viene.",
  "Te ganaste una mesa sin comandas y sin prisas.",
  "Tu energía merece el mismo cuidado que das a los demás.",
  "La semana salió adelante gracias a manos como las tuyas.",
  "Hoy el tiempo está de tu lado: úsalo a tu ritmo.",
  "Un buen descanso también es una forma de celebrar.",
  "Que hoy alguien más se encargue de los platos.",
  "Las mejores ideas también nacen cuando bajas el ritmo.",
  "No necesitas hacer más para merecer un día tranquilo.",
  "Tu próxima gran semana empieza con una buena pausa.",
  "Hay mucho que celebrar en todo lo que lograste.",
  "Hoy cambia el servicio por algo que te haga sonreír.",
  "Una tarde sin reloj puede ser el mejor plan.",
  "Respira: por hoy, los fuegos pueden esperar.",
];

export const SUNDAY_MISSIONS = [
  "Ve sin prisa a Pizca de Sal, come rico y disfruta estar del otro lado de la mesa.",
  "Visita Bendita Costilla en Playa del Carmen, come a gusto y brinda por la semana que salió adelante.",
  "Date una escapada tranquila a Sinónimo en Playa y pide lo que más se te antoje de la carta.",
  "Cura la semana intensa con una orden completa en Tacos El Rey, en Playa, sin mirar el reloj.",
  "Cierra la tarde con un antojo dulce en Mini Hotcakes Morita, en Playa del Carmen.",
  "Ve al restaurante que te recomendó un compañero durante la semana.",
  "Mira esa película pendiente sin tocar el celular.",
  "Duerme sin alarma y deja que tu cuerpo marque el ritmo.",
  "Camina cerca del mar al atardecer en Playa del Carmen.",
  "Invita un café o postre a alguien especial sin hablar de trabajo.",
  "Prepara un desayuno largo con tu música favorita.",
  "Lee unas páginas en un lugar tranquilo.",
  "Pasa una tarde de juegos con alguien que quieres.",
  "Descubre un parque o un rincón verde cerca de casa.",
  "Escucha un disco completo sin hacer otra cosa.",
  "Disfruta una siesta sin ponerle duración.",
  "Elige un café nuevo y pide algo que nunca hayas probado.",
  "Dedica una hora a ese pasatiempo que siempre queda para después.",
  "Da un paseo sin destino y vuelve cuando te apetezca.",
];

export function isSundayInCancun(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return false;
  return parsed.getUTCDay() === 0;
}

export function pickDifferent(items: readonly string[], previous: string | null, random = Math.random()): string {
  const options = items.filter((item) => item !== previous);
  if (options.length === 0) throw new Error("Se necesitan opciones para tirar el dado.");
  return options[Math.floor(random * options.length)];
}
