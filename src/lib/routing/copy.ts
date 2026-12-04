/**
 * The one plain line that says who a letter goes to and why. English and
 * Spanish. No dashes, flat sentences.
 */
import type { BodyId, Lang, RoutingDecision } from './types';

const NAME: Record<BodyId, { en: string; es: string }> = {
  us_congress: { en: 'your U.S. senators and representative', es: 'sus senadores y su representante federales' },
  us_senate: { en: 'your U.S. senators', es: 'sus senadores federales' },
  us_house: { en: 'your U.S. representative', es: 'su representante federal' },
  state_legislature: { en: 'your state legislators', es: 'sus legisladores estatales' },
  city_council: { en: 'your city council', es: 'su concejo municipal' },
  county_commission: { en: 'your county commission', es: 'su comisión del condado' },
  school_board: { en: 'your school board', es: 'su junta escolar' },
  utility_regulator: { en: 'the state utilities commission', es: 'la comisión estatal de servicios públicos' },
  transit_board: { en: 'the transit board', es: 'la junta de transporte público' },
  special_district: { en: 'the special district board', es: 'la junta del distrito especial' },
  planning_commission: { en: 'the planning commission', es: 'la comisión de planificación' },
  state_agency: { en: 'the state agency', es: 'la agencia estatal' },
  federal_agency: { en: 'the federal agency', es: 'la agencia federal' },
  court: { en: 'the court', es: 'el tribunal' },
  governor: { en: 'the governor', es: 'el gobernador' },
  unclear: { en: 'the right office', es: 'la oficina correcta' },
};

const T = {
  en: {
    goes: (to: string, why: string) => `This goes to ${to}${why ? `, because ${why}` : ''}.`,
    unclear: (to: string) => `We could not tell which office can act on this, so it goes to ${to} for now.`,
    via: (holder: string, to: string) => `${holder} decides this, and we cannot reach it from here. This goes to ${to}, who can influence it.`,
    noReach: (holder: string) => `${holder} decides this, and we cannot reach it from here. We will draft the letter for you to send yourself.`,
    notRight: 'Not right? Choose who should get it.',
  },
  es: {
    goes: (to: string, why: string) => `Esto va a ${to}${why ? `, porque ${why}` : ''}.`,
    unclear: (to: string) => `No pudimos saber qué oficina puede actuar sobre esto, así que por ahora va a ${to}.`,
    via: (holder: string, to: string) => `${holder} decide esto, y no podemos contactarla desde aquí. Esto va a ${to}, quienes pueden influir en la decisión.`,
    noReach: (holder: string) => `${holder} decide esto, y no podemos contactarla desde aquí. Le prepararemos la carta para que la envíe usted.`,
    notRight: '¿No es correcto? Elija quién debe recibirla.',
  },
} as const;

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * `canChange` is false when the screen has no control for changing recipients;
 * the line then states the decision without promising one.
 */
export function routingLine(d: RoutingDecision, lang: Lang = 'en', canChange = true): string {
  const l = lang === 'es' ? 'es' : 'en';
  const t = T[l];
  const n = (b: BodyId) => NAME[b][l];
  let line: string;
  if (d.status === 'unclear') {
    line = t.unclear(n(d.targets.chamber === 'house' ? 'us_house' : 'us_congress'));
  } else if (d.status === 'unreachable') {
    const holder = cap(n(d.bodies[0]));
    line = d.viaBody ? t.via(holder, n(d.viaBody)) : t.noReach(holder);
  } else {
    line = t.goes(d.bodies.map(n).join(l === 'es' ? ' y ' : ' and '), d.reason.replace(/[.!]+$/, ''));
  }
  return d.needsConfirmation && canChange ? `${line} ${t.notRight}` : line;
}
