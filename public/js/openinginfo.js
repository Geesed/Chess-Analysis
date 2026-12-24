// What the main openings are about, in words. Names are those of the lichess list (data/lines.json).
// [name, who chooses it, idea, what White wants, what Black wants]
import { GUIDE } from './openingguide.js';
import { familyOf } from './families.js';

const LIST = [
  // White, 1.e4
  ['Italian Game', 'w', 'The bishop on c4 eyes f7, the weakest point in Black’s camp. White develops quickly and castles early.', 'castle, support the center with c3, and push d4 at once or slowly after d3', 'develop with …Nf6 and …Bc5, castle, and free the game with …d5 when it works'],
  ['Italian Game: Evans Gambit', 'w', 'White gives a pawn with b4 to gain time for c3 and d4, and attacks before Black has castled.', 'build a big center with c3 and d4, and open lines toward the king', 'return the pawn at a good moment in exchange for finishing development'],
  ['Ruy Lopez', 'w', 'The bishop on b5 puts pressure on the knight that defends e5. The threat to win the pawn is not real yet, but it shapes the whole game.', 'castle, play c3 and d4, and keep a lasting space advantage', 'chase the bishop with …a6 and …b5, or hit e4 with …Nf6, and hold the center'],
  ['Scotch Game', 'w', 'White opens the center on move three instead of building up slowly.', 'use the free lines and extra space for quick development', 'attack the knight on d4 and the pawn on e4 with …Nf6 and …Bc5'],
  ['Four Knights Game', 'w', 'All knights come out first. Sound and symmetrical, and easy to learn.', 'break the symmetry with Bb5 or d4', 'keep the balance, and answer Bb5 with the active …Nd4 or the solid …Bb4'],
  ['Vienna Game', 'w', 'The knight on c3 guards e4 and leaves the f-pawn free, so f4 can come with more support than in the King’s Gambit.', 'play f4 or Bc4 and aim at the king', 'answer f4 with …d5, hitting back in the center'],
  ["King's Gambit", 'w', 'White offers the f-pawn to pull Black’s e-pawn away, and gets the center and the f-file. It also loosens White’s own king.', 'play Nf3 and d4, win the f4 pawn back and attack down the f-file', 'keep the pawn with …g5, or give it back with …d5 for easy development'],
  ["Bishop's Opening", 'w', 'Like the Italian, but the knight waits, which avoids the Petrov and keeps f4 possible.', 'develop with d3 and Nf3 or Nc3, and castle', 'play …Nf6 and prepare …c6 and …d5'],
  // Black against 1.e4
  ['Sicilian Defense', 'b', 'Black fights for d4 with a side pawn, so the position is unbalanced from the first move. Black’s most popular way to play for a win.', 'open the center with d4 and use the lead in development to attack', 'use the half-open c-file and the extra center pawn, and strike with …d5 or …b5'],
  ['Sicilian Defense: Najdorf Variation', 'b', '…a6 keeps white pieces off b5 and prepares …e5 or …b5. Flexible, sharp and full of theory.', 'attack, often with Be3, f3 and Qd2 and castling long, or with Bg5', 'gain space with …e5 or …b5 and press on the c-file'],
  ['Sicilian Defense: Dragon Variation', 'b', 'The bishop goes to g7, where it looks down the long diagonal at White’s queenside.', 'in the sharpest lines castle long, trade the dragon bishop with Bh6 and push the h-pawn', 'attack on the c-file, often with a rook sacrifice on c3'],
  ['Sicilian Defense: Alapin Variation', 'w', 'With c3 White prepares d4 so that a pawn can take back, avoiding most Sicilian theory.', 'get two pawns side by side on d4 and e4', 'hit e4 straight away with …d5 or …Nf6'],
  ['Sicilian Defense: Closed', 'w', 'White leaves the center closed and builds up on the kingside.', 'play g3, Bg2, d3 and f4, then push the kingside pawns', 'gain space on the queenside with …b5, and control d4'],
  ['French Defense', 'b', 'Black lets White have the center and attacks it at once with …d5. Solid, but the bishop on c8 is hard to bring out.', 'use the extra space, often with e5 and play on the kingside', 'undermine the pawn chain with …c5 and …f6, and find work for the c8 bishop'],
  ['Caro-Kann Defense', 'b', 'Black supports …d5 with the c-pawn, so the light-squared bishop can come out, unlike in the French.', 'use the space advantage and develop freely', 'bring the bishop out to f5 or g4, play …e6, and stay solid with a sound pawn structure'],
  ['Scandinavian Defense', 'b', 'Black challenges e4 on move one. The queen comes out early, but the plans are simple.', 'gain time by attacking the queen, and take the center with d4', 'develop smoothly with …Nf6, …c6 and …Bf5 or …Bg4'],
  ['Pirc Defense', 'b', 'Black lets White build a center, develops around it, and attacks it later.', 'take the center with d4 and Nc3, and choose between f4 and quiet development', 'castle, then strike with …e5 or …c5'],
  ['Alekhine Defense', 'b', 'The knight invites White’s pawns forward so that they become targets.', 'keep the space without overstretching', 'attack the advanced center with …d6, …Nc6 and …Bg4'],
  ["Petrov's Defense", 'b', 'Black counterattacks e4 instead of defending e5. Solid and fairly balanced.', 'use the small lead in time that the e-file gives', 'win the e4 pawn back safely (…d6 first!) and develop'],
  ['Philidor Defense', 'b', 'Black guards e5 with a pawn. Compact and a little passive.', 'use the extra space after d4', 'develop with …Nf6, …Nbd7, …Be7 and hold e5'],
  // White, 1.d4 and others
  ["Queen's Gambit", 'w', 'White offers the c-pawn to draw Black’s d-pawn away from the center. The pawn can nearly always be won back.', 'develop, put pressure on d5 and play e4 when possible', 'hold d5 with …e6 or …c6, or take on c4 and develop while White wins it back'],
  ['London System', 'w', 'White brings the bishop out before closing it in with e3. The same set-up works against nearly everything.', 'play e3, Nf3, c3, Bd3 and Nbd2, and put a knight on e5', 'challenge the center with …c5 and the bishop with …Bd6 or …Nh5, and look at …Qb6 against b2'],
  ['Catalan Opening', 'w', 'A Queen’s Gambit with the bishop on g2, pressing along the long diagonal.', 'castle, win c4 back if taken, and use the pressure on b7 and d5', 'hold the center, or take on c4 and get …c5 or …b5 in'],
  ['Trompowsky Attack', 'w', 'White hits the knight with the bishop at once, avoiding the main Indian openings.', 'double Black’s pawns, or gain time in the center', 'jump to e4 with the knight, or accept doubled pawns for the pair of bishops'],
  ['Blackmar-Diemer Gambit', 'w', 'White gives a center pawn for open lines and quick development. Dangerous, but not fully sound.', 'take back on f3 with a piece and attack', 'develop calmly, trade pieces and keep the extra pawn'],
  ['English Opening', 'w', 'White controls d5 from the side and keeps the center pawns back.', 'play g3 and Bg2, and expand on the queenside', 'take space with …e5, mirror with …c5, or go for an Indian set-up'],
  ['Réti Opening', 'w', 'White attacks d5 from a distance with c4 and the bishop from g2 rather than occupying the center.', 'press on d5 and strike in the center later', 'build a solid center with …c6 or …e6, or push …d4'],
  ['Bird Opening', 'w', 'The f-pawn takes control of e5, like a Dutch Defense with an extra move. The king is a little weaker for it.', 'put a knight on e5 and attack on the kingside', 'play …d5 and …g6, or offer the From Gambit with …e5'],
  // Black against 1.d4
  ["Queen's Gambit Declined", 'b', 'Black holds d5 with …e6. One of the soundest answers to 1.d4, at the cost of a slow bishop on c8.', 'pin with Bg5 or play Bf4, and press on the queenside or in the center', 'castle, and free the game with …c5 or by taking on c4 at the right time'],
  ["Queen's Gambit Accepted", 'b', 'Black takes on c4 and uses the time White needs to win the pawn back.', 'win c4 back with the bishop and take the center with e4 or e3', 'play …Nf6, …e6 and …c5 rather than hang on to the pawn'],
  ['Slav Defense', 'b', 'Black holds d5 with …c6, so the c8 bishop can still get out.', 'develop with Nf3 and Nc3, and press on d5 and b7', 'bring the bishop to f5 or g4, or take on c4 and support it with …b5'],
  ['Semi-Slav Defense', 'b', 'Pawns on c6 and e6 give Black a very firm center, and …dxc4 with …b5 is always in the air.', 'choose between the calm e3 and the sharp Bg5', 'take on c4, gain space with …b5, and free the c8 bishop'],
  ["King's Indian Defense", 'b', 'Black castles first and lets White take the center, then attacks it. The usual result is a race between the two wings.', 'expand on the queenside with c5', 'play …e5, then …f5 and attack the king'],
  ['Nimzo-Indian Defense', 'b', 'The pin on the c3 knight stops White from playing e4. Black is ready to give up the bishop to double the pawns.', 'use the pair of bishops and get e4 in', 'castle, keep control of e4, and attack the doubled c-pawns'],
  ["Queen's Indian Defense", 'b', 'The bishop goes to b7 to control e4 from afar.', 'play g3 to oppose the bishop, and take space', 'control e4 and strike with …d5 or …c5'],
  ['Grünfeld Defense', 'b', 'Black lets White have a big pawn center and then aims everything at it.', 'keep the center standing and push d5 or start a kingside attack', 'attack d4 with …c5, …Nc6, …Bg7 and …Bg4'],
  ['Benoni Defense: Modern Variation', 'b', 'Black lets White have space in the center and gets an unbalanced pawn structure, with more pawns on the queenside.', 'use the space and the extra center pawn to prepare e5', 'use the half-open e-file and the g7 bishop, and push the queenside pawns with …a6 and …b5'],
  ['Benko Gambit', 'b', 'Black gives a pawn on the queenside for lasting pressure on the a- and b-files.', 'keep the pawn, or give it back to finish development', 'put rooks on a8 and b8 and the bishop on g7, and lean on a2 and b2'],
  ['Dutch Defense', 'b', 'The f-pawn takes control of e4 and prepares a kingside attack. The king is slightly weaker for it.', 'play g3 and Bg2, castle, and push e4', 'choose a set-up with …g6, …d6 or …d5, and attack on the kingside'],
  ['Englund Gambit', 'b', 'A trap-laden pawn offer. If White knows the answers, Black is simply worse.', 'take the pawn, develop, and watch the queen on b4', 'hope for tricks on b2 and the e5 pawn'],
];

export const INFO = new Map(LIST.map(([name, side, idea, white, black]) => [name, { name, side, idea, w: white, b: black }]));

const up = (n) => (n.includes(',') ? n.slice(0, n.lastIndexOf(',')) : n.includes(':') ? n.slice(0, n.lastIndexOf(':')) : '');
/** What a table says about an opening, or about the one it is a variation of. */
function lookUp(table, name) {
  for (let n = name; n; n = up(n)) if (table(n)) return table(n);
  return table(familyOf(name)) || null;
}
export const infoFor = (name = '') => lookUp((n) => INFO.get(n), name);
export const guideFor = (name = '') => lookUp((n) => GUIDE[n], name);

/** Set-ups played against nearly everything: one course covers them all. */
export const SYSTEMS = { 'London System': { root: 'd4', color: 'w', system: ['Bf4'] } };

/** Where the most popular move would leave the plan described above: [line, move to teach instead]. */
export const PICKS = [
  ['e4 c5 Nc3 Nc6', 'g3'],
  ['e4 c5 Nc3 e6', 'g3'],
  ['e4 c5 Nc3 d6', 'g3'],
  ['d4 d5 c4 c6 Nc3 Nf6 Nf3', 'dxc4'],
];
