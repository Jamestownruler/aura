/**
 * Seed rosters — mirrors the app's bundled data:
 *  - 10-Betelgeuse (AM): the 29 real pilot students with face+palm templates
 *    (the bench stores template PRESENCE, never embeddings — biometrics are
 *    placeholders here).
 *  - 10-Gumamela (PM): the 23 fake-LRN placeholder students, no templates.
 */

export interface SeedStudent {
  name: string;
  lrn: string;
  gender: 'M' | 'F';
  section: 'am' | 'pm';
  hasFace: boolean;
  hasPalm: boolean;
}

const BETELGEUSE: Array<[string, string, 'M' | 'F']> = [
  ['Docdocil, Mc Jovan V.', '107924170382', 'M'],
  ['Paira, Sarah Jane C.', '107914160097', 'F'],
  ['Bantayaon, Aiden James A.', '402029160009', 'M'],
  ['Frani, Cyrille Mae E.', '107988160025', 'F'],
  ['De Lara, Ronn Gian C.', '402064160006', 'M'],
  ['Marco, Anica Paula D.', '107911160103', 'F'],
  ['Pakingan, Klein G.', '424257150038', 'M'],
  ['Gaitan, Melaine Jillian O.', '107911160079', 'F'],
  ['Semotin, Jillian D.', '107912160090', 'F'],
  ['Mendoza, Ethan Kerr', '401909160013', 'M'],
  ['Rodrin, Shane Ann A.', '107914160040', 'F'],
  ['De Galicia, Nathaniel Kyle P.', '107914160047', 'M'],
  ['Llamas, Ma. Ysabella D.', '107902160274', 'F'],
  ['Habla, Ron Clarence G.', '401907160020', 'M'],
  ['Fenellere, Fretzie Jel D.', '107914160034', 'F'],
  ['Dela Cuesta, Prince Z. Zachary M.', '1070114160064', 'M'],
  ['Ignaco, Solenn Angela P.', '107402160314', 'F'],
  ['San Gaspar, Kriz Carmelle P.', '136485160271', 'F'],
  ['Roman, Bryiel Sabrina', '107906160060', 'F'],
  ['Yangorin, Marc Elric T.', '107961160123', 'M'],
  ['Caguimbal, Jayemy Chloe F.', '401954160030', 'F'],
  ['Sibbaluca, Kylie Kier T.', '406669150161', 'F'],
  ['Tiopez, Jaden S.', '107963160040', 'M'],
  ['Santos, Yhasmine Micah F.', '107911160023', 'F'],
  ['Antiola, Alexander B.', '107901160027', 'M'],
  ['Garcia, Darshen Icah B.', '108018160116', 'F'],
  ['Abante, Rheiven Nicole B.', '107911160019', 'F'],
  ['Nati, Alexis', '107901150180', 'M'],
  ['Ramos, Joezer F.', '107924160150', 'M'],
];

const GUMAMELA_NAMES: Array<[string, 'M' | 'F']> = [
  ['Abad, Maria Clara S.', 'F'], ['Bautista, Juan Miguel R.', 'M'], ['Cruz, Angelica P.', 'F'],
  ['Dela Rosa, Jose Antonio L.', 'M'], ['Domingo, Kristine Mae T.', 'F'], ['Enriquez, Mark Anthony G.', 'M'],
  ['Flores, Jasmine R.', 'F'], ['Garcia, Kevin Joshua M.', 'M'], ['Hernandez, Sophia L.', 'F'],
  ['Ibarra, Gabriel S.', 'M'], ['Jimenez, Bea Nicole C.', 'F'], ['Lopez, Rafael D.', 'M'],
  ['Mendoza, Ana Patricia V.', 'F'], ['Navarro, Christian J.', 'M'], ['Ocampo, Isabela F.', 'F'],
  ['Pascual, Liam A.', 'M'], ['Quinto, Camille B.', 'F'], ['Reyes, Nathaniel E.', 'M'],
  ['Santos, Eliana M.', 'F'], ['Torres, Andres P.', 'M'], ['Uy, Trisha K.', 'F'],
  ['Villanueva, Miguel H.', 'M'], ['Zamora, Bianca R.', 'F'],
];

export function buildSeeds(): SeedStudent[] {
  const seeds: SeedStudent[] = [];
  for (const [name, lrn, gender] of BETELGEUSE) {
    seeds.push({ name, lrn, gender, section: 'am', hasFace: true, hasPalm: true });
  }
  GUMAMELA_NAMES.forEach(([name, gender], i) => {
    seeds.push({ name, lrn: `1300000001${String(i + 1).padStart(2, '0')}`, gender, section: 'pm', hasFace: false, hasPalm: false });
  });
  return seeds;
}
