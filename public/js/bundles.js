// Openings that share ideas, structures or a job in your repertoire, to be trained together.
// members: names from the opening list; the name of a folder stands for its main opening.
export const BUNDLES = [
  {
    id: 'vs-e4-replies', color: 'w', name: 'Ready for anything after 1.e4',
    about: 'A good answer to every serious reply to 1.e4.',
    members: ["King's Pawn Game", 'Sicilian Defense', 'French Defense', 'Caro-Kann Defense', 'Scandinavian Defense', 'Pirc Defense', 'Modern Defense', 'Alekhine Defense', 'Nimzowitsch Defense', 'Owen Defense', "Petrov's Defense", 'Philidor Defense'],
  },
  {
    id: 'bishop-c4', color: 'w', name: 'Bishop to c4: attacks on f7',
    about: 'Quick development and an early eye on f7, in the Italian and its relatives.',
    members: ['Italian Game', 'Italian Game: Giuoco Piano', 'Italian Game: Giuoco Pianissimo', 'Italian Game: Two Knights Defense', 'Italian Game: Evans Gambit', 'Scotch Game: Scotch Gambit', "Bishop's Opening", 'Vienna Game: Stanley Variation'],
  },
  {
    id: 'gambits-white', color: 'w', name: 'Gambits for White',
    about: 'A pawn for speed and open lines. The same things keep winning: develop with threats, open files, hit f7.',
    members: ["King's Gambit", "King's Gambit Accepted", "King's Gambit Declined: Classical Variation", "King's Gambit Declined: Falkbeer Countergambit", 'Vienna Gambit, with Max Lange Defense', 'Danish Gambit', 'Danish Gambit Accepted', 'Italian Game: Evans Gambit', 'Scotch Game: Scotch Gambit', 'Sicilian Defense: Smith-Morra Gambit', 'Blackmar-Diemer Gambit'],
  },
  {
    id: 'anti-sicilian', color: 'w', name: 'Anti-Sicilians',
    about: 'Ways to meet the Sicilian without the theory of the open lines.',
    members: ['Sicilian Defense: Alapin Variation', 'Sicilian Defense: Closed', 'Sicilian Defense: Grand Prix Attack', 'Sicilian Defense: Smith-Morra Gambit', 'Sicilian Defense: Nyezhmetdinov-Rossolimo Attack', 'Sicilian Defense: Moscow Variation', 'Sicilian Defense: Bowdler Attack', 'Sicilian Defense: Wing Gambit'],
  },
  {
    id: 'open-sicilian-white', color: 'w', name: 'Open Sicilians, as White',
    about: 'Nf3 and d4 against each of Black’s main set-ups.',
    members: ['Sicilian Defense: Najdorf Variation', 'Sicilian Defense: Dragon Variation', 'Sicilian Defense: Accelerated Dragon', 'Sicilian Defense: Classical Variation', 'Sicilian Defense: Lasker-Pelikan Variation', 'Sicilian Defense: Taimanov Variation', 'Sicilian Defense: Kan Variation', 'Sicilian Defense: Scheveningen Variation', 'Sicilian Defense: Four Knights Variation'],
  },
  {
    id: 'queens-gambit', color: 'w', name: 'The Queen’s Gambit and its replies',
    about: 'Pressure on d5 with c4, whichever way Black holds it or gives it up.',
    members: ["Queen's Gambit Declined", "Queen's Gambit Accepted", 'Slav Defense', 'Semi-Slav Defense', 'Tarrasch Defense', "Queen's Gambit Declined: Albin Countergambit", "Queen's Gambit Declined: Chigorin Defense", "Queen's Gambit Declined: Exchange Variation", 'Catalan Opening'],
  },
  {
    id: 'd4-systems', color: 'w', name: '1.d4 without c4',
    about: 'Set-ups that look alike in most games, so there is less to remember.',
    members: ['London System', 'Colle System', 'Torre Attack', 'Trompowsky Attack', 'Rapport-Jobava System', 'Richter-Veresov Attack', 'Stonewall Attack'],
  },
  {
    id: 'flank', color: 'w', name: 'Flank openings',
    about: 'Control the center from the side first, and occupy it later.',
    members: ['English Opening', "English Opening: King's English Variation", 'English Opening: Symmetrical Variation', 'English Opening: Agincourt Defense', 'English Opening: Anglo-Indian Defense', 'Réti Opening', "King's Indian Attack", 'Nimzo-Larsen Attack', 'Bird Opening'],
  },
  {
    id: 'e5-black', color: 'b', name: '1…e5 against everything',
    about: 'What to play when White tries each of the open games.',
    members: ['Italian Game', 'Ruy Lopez', 'Scotch Game', 'Four Knights Game', 'Vienna Game', "King's Gambit", "Bishop's Opening", 'Center Game', 'Danish Gambit', 'Ponziani Opening'],
  },
  {
    id: 'open-sicilian', color: 'b', name: 'The main Sicilians',
    about: 'The same half-open c-file and queenside play, with different pawns behind it.',
    members: ['Sicilian Defense: Najdorf Variation', 'Sicilian Defense: Dragon Variation', 'Sicilian Defense: Accelerated Dragon', 'Sicilian Defense: Classical Variation', 'Sicilian Defense: Lasker-Pelikan Variation', 'Sicilian Defense: Taimanov Variation', 'Sicilian Defense: Kan Variation', 'Sicilian Defense: Scheveningen Variation', 'Sicilian Defense: Four Knights Variation'],
  },
  {
    id: 'anti-sicilian-black', color: 'b', name: 'Sicilian: meeting the sidelines',
    about: 'What to do when White avoids the open lines. At club level that is most games.',
    members: ['Sicilian Defense: Alapin Variation', 'Sicilian Defense: Closed', 'Sicilian Defense: Grand Prix Attack', 'Sicilian Defense: Smith-Morra Gambit', 'Sicilian Defense: Nyezhmetdinov-Rossolimo Attack', 'Sicilian Defense: Moscow Variation', 'Sicilian Defense: Bowdler Attack', 'Sicilian Defense: Wing Gambit'],
  },
  {
    id: 'solid-e4', color: 'b', name: 'French and Caro-Kann',
    about: 'A pawn on d5 with support, and a fight against White’s center.',
    members: ['French Defense', 'French Defense: Advance Variation', 'French Defense: Exchange Variation', 'French Defense: Tarrasch Variation', 'French Defense: Winawer Variation', 'French Defense: Classical Variation', 'Caro-Kann Defense', 'Caro-Kann Defense: Advance Variation', 'Caro-Kann Defense: Exchange Variation', 'Caro-Kann Defense: Panov Attack', 'Caro-Kann Defense: Two Knights Attack', 'Caro-Kann Defense: Classical Variation'],
  },
  {
    id: 'fianchetto', color: 'b', name: 'Bishop to g7',
    about: 'Defenses built on …g6 and …Bg7: White gets the center, and Black attacks it.',
    members: ["King's Indian Defense", 'Grünfeld Defense', 'Pirc Defense', 'Modern Defense', 'Sicilian Defense: Dragon Variation', 'Sicilian Defense: Accelerated Dragon', 'Benoni Defense: Modern Variation', 'Benko Gambit', 'Dutch Defense: Leningrad Variation'],
  },
  {
    id: 'e6-indian', color: 'b', name: 'Indian defenses with …e6',
    about: 'Pieces instead of pawns to control e4: the Nimzo-Indian and what goes with it.',
    members: ['Nimzo-Indian Defense', "Queen's Indian Defense", 'Bogo-Indian Defense', 'Catalan Opening', 'Benoni Defense: Modern Variation'],
  },
  {
    id: 'd5-black', color: 'b', name: '1…d5 against 1.d4',
    about: 'Classical answers to 1.d4, including the systems without c4.',
    members: ["Queen's Gambit Declined", "Queen's Gambit Accepted", 'Slav Defense', 'Semi-Slav Defense', 'Tarrasch Defense', 'London System', 'Colle System', 'Blackmar-Diemer Gambit'],
  },
  {
    id: 'gambits-black', color: 'b', name: 'Gambits for Black',
    about: 'Counter-gambits that take White out of the plan. Some are risky: the evaluation tells you which.',
    members: ['Benko Gambit', 'Budapest Gambit', "Queen's Gambit Declined: Albin Countergambit", 'Blumenfeld Countergambit', 'Ruy Lopez: Marshall Attack', 'Ruy Lopez: Schliemann Defense', 'Elephant Gambit', 'Latvian Gambit', 'Englund Gambit', 'Scandinavian Defense: Icelandic-Palme Gambit'],
  },
];
