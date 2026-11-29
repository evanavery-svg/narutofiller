// Extras for both shows: must-watch episodes, jutsu cards and arc quizzes. Written for this app.
//
// mustWatch: { episode number: why }. The marker shows on any episode, but the reason only once
//   you've watched (or skipped) it, so it never gives anything away.
// cards: one per canon arc, in story order. Finishing the arc (every part of it, if a filler arc
//   splits it) unlocks the card and its quiz.
//   arc: the arc's name exactly as in the episode data. jutsu, jp (Japanese), user, icon, desc,
//   colors: [light, dark] for the card's gradient.
//   quiz: three questions about that arc only (nothing later), each [question, right answer,
//   wrong answer, wrong answer]. The app shuffles the choices.
const EXTRAS = {
  naruto: {
    mustWatch: {
      1: "Where it all starts: Iruka, the Nine-Tails and the Shadow Clone Jutsu.",
      19: "Zabuza and Haku's last stand, one of Part I's most emotional endings.",
      49: "Rock Lee opens the Inner Gates against Gaara, one of the most famous fights in the series.",
      62: "Naruto vs. Neji: the underdog proves fate wrong.",
      73: "The Third Hokage's final jutsu against Orochimaru.",
      79: "Naruto vs. Gaara, two jinchūriki, and Gamabunta vs. Shukaku.",
      84: "Itachi comes back, and Sasuke faces him.",
      94: "Naruto's first real Rasengan.",
      96: "The three Sannin, and three giant summons.",
      126: "Gaara vs. Kimimaro: the Sand's ultimate defense.",
      134: "The Valley of the End: Naruto and Sasuke's fight, beautifully animated."
    },
    cards: [
      { arc: "Land of Waves", jutsu: "Shadow Clone Jutsu", jp: "影分身の術", user: "Naruto Uzumaki", icon: "👥", colors: ["#ffa94d", "#d9480f"],
        desc: "Real copies, not illusions. Naruto makes them by the hundred.",
        quiz: [
          ["What does Tazuna do for a living?", "He builds bridges", "He catches fish", "He sells weapons"],
          ["What does Kakashi have the team practice to control their chakra?", "Climbing trees without hands", "Walking on hot coals", "Sitting under a waterfall"],
          ["What does Haku trap Naruto and Sasuke inside?", "A dome of ice mirrors", "A water prison", "A web of chakra threads"]
        ] },
      { arc: "Chūnin Exams", jutsu: "Primary Lotus", jp: "表蓮華", user: "Rock Lee", icon: "🪷", colors: ["#69db7c", "#2b8a3e"],
        desc: "A forbidden taijutsu that opens the first of the Eight Gates.",
        quiz: [
          ["What does each team need in the Forest of Death?", "A Heaven Scroll and an Earth Scroll", "Two forehead protectors", "Kakashi's bells"],
          ["Who does Rock Lee fight in the preliminaries?", "Gaara", "Neji", "Kiba"],
          ["Who teaches Naruto the Summoning Jutsu?", "Jiraiya", "Kakashi", "Ebisu"]
        ] },
      { arc: "Konoha Crush", jutsu: "Summoning Jutsu", jp: "口寄せの術", user: "Naruto Uzumaki", icon: "🐸", colors: ["#e8590c", "#862e0b"],
        desc: "A contract signed in blood calls Gamabunta, Chief Toad of Mount Myōboku.",
        quiz: [
          ["Who faces Orochimaru on the rooftop?", "The Third Hokage", "Jiraiya", "Kakashi"],
          ["Which village joins the Sound in attacking the Leaf?", "The Sand", "The Mist", "The Cloud"],
          ["What does Naruto summon to fight Shukaku?", "Gamabunta", "Katsuyu", "Manda"]
        ] },
      { arc: "Search for Tsunade", jutsu: "Rasengan", jp: "螺旋丸", user: "Naruto Uzumaki", icon: "🌀", colors: ["#74c0fc", "#1864ab"],
        desc: "A spinning sphere of pure chakra, made without a single hand sign.",
        quiz: [
          ["Which two Akatsuki members come looking for Naruto?", "Itachi and Kisame", "Kabuto and Orochimaru", "Zabuza and Haku"],
          ["What does Naruto bet Tsunade he can learn in a week?", "The Rasengan", "The Chidori", "The Summoning Jutsu"],
          ["Who travels with Tsunade as her assistant?", "Shizune", "Anko", "Kurenai"]
        ] },
      { arc: "Sasuke Recovery Mission", jutsu: "Chidori", jp: "千鳥", user: "Sasuke Uchiha", icon: "⚡", colors: ["#91a7ff", "#3b2f8f"],
        desc: "Lightning in the palm of the hand, with the sound of a thousand birds.",
        quiz: [
          ["Who leads the team sent after Sasuke?", "Shikamaru", "Neji", "Kakashi"],
          ["Who arrives from the Sand to fight Kimimaro alongside Lee?", "Gaara", "Kankurō", "Temari"],
          ["Where do Naruto and Sasuke have their fight?", "The Valley of the End", "The Forest of Death", "The Naka Shrine"]
        ] }
    ]
  },
  shippuden: {
    mustWatch: {
      26: "Chiyo and Sakura vs. Sasori: puppets against the puppet master, and Sakura's best fight.",
      80: "Asuma's last words to Team 10. Hard to watch, impossible to skip.",
      87: "Shikamaru's revenge on Hidan, planned move by move.",
      88: "Naruto's Wind Style: Rasenshuriken, the jutsu he trained so hard for.",
      133: "Jiraiya's last fight and his final message, one of the saddest episodes of the series.",
      138: "The end of Sasuke and Itachi's fight, after years of build-up.",
      141: "The truth about Itachi. It changes how you see everything before it.",
      166: "Hinata stands between Naruto and Pain, and says what she's never said.",
      168: "Inside his own seal, Naruto meets someone he's always wanted to meet.",
      175: "The whole village welcomes Naruto home as a hero.",
      249: "Naruto finally gets to talk to his mother.",
      297: "Gaara faces his father, and learns how his mother really felt about him.",
      299: "Itachi and Naruto talk about Sasuke, and about being acknowledged.",
      322: "Madara Uchiha walks onto the battlefield.",
      339: "Itachi's goodbye to Sasuke.",
      364: "Neji protects Naruto and Hinata.",
      373: "Naruto, Sasuke and Sakura fight side by side again, as Team 7.",
      420: "Might Guy opens all eight gates against Madara.",
      476: "Naruto and Sasuke's final battle begins at the Valley of the End.",
      478: "The end of their fight, and the meaning of the Unison Sign."
    },
    cards: [
      { arc: "Kazekage Rescue Mission", jutsu: "Kamui", jp: "神威", user: "Kakashi Hatake", icon: "👁️", colors: ["#9775fa", "#3b1f7a"],
        desc: "Kakashi's Mangekyō twists space and sends whatever it targets away.",
        quiz: [
          ["Who do the Akatsuki capture at the start?", "Gaara", "Kankurō", "Temari"],
          ["Which elderly Sand ninja fights Sasori with Sakura?", "Chiyo", "Ebizō", "Baki"],
          ["Which Akatsuki member's jutsu uses explosive clay?", "Deidara", "Sasori", "Kisame"]
        ] },
      { arc: "Tenchi Bridge Reconnaissance Mission", jutsu: "Wood Release", jp: "木遁", user: "Yamato", icon: "🌳", colors: ["#8ce99a", "#2b6a3a"],
        desc: "The First Hokage's lost nature, grown into houses, pillars and cages.",
        quiz: [
          ["Who leads Team Kakashi while Kakashi recovers?", "Yamato", "Might Guy", "Asuma"],
          ["Who joins the team from Danzō's Root?", "Sai", "Shino", "Kiba"],
          ["Who was Sasori's spy, due at the bridge?", "Kabuto", "Orochimaru", "Danzō"]
        ] },
      { arc: "Akatsuki Suppression Mission", jutsu: "Wind Style: Rasenshuriken", jp: "風遁・螺旋手裏剣", user: "Naruto Uzumaki", icon: "🌪️", colors: ["#66d9e8", "#0b7285"],
        desc: "A Rasengan with wind nature, sharp enough to cut at every cell.",
        quiz: [
          ["Which two Akatsuki members do Team 10 go after?", "Hidan and Kakuzu", "Itachi and Kisame", "Deidara and Tobi"],
          ["What new jutsu does Naruto use against Kakuzu?", "Wind Style: Rasenshuriken", "Chidori", "Primary Lotus"],
          ["Who defeats Hidan?", "Shikamaru", "Kakashi", "Chōji"]
        ] },
      { arc: "Itachi Pursuit Mission", jutsu: "Explosive Clay", jp: "起爆粘土", user: "Deidara", icon: "🐦", colors: ["#ffd43b", "#b35c00"],
        desc: "Clay sculptures packed with chakra. To Deidara, art is an explosion.",
        quiz: [
          ["What does Sasuke name his new team?", "Hebi", "Kumo", "Ne"],
          ["Which Akatsuki member fights Sasuke in this arc?", "Deidara", "Kisame", "Kakuzu"],
          ["Which member of Sasuke's team wants the Seven Swordsmen's blades?", "Suigetsu", "Jūgo", "Karin"]
        ] },
      { arc: "Tale of Jiraiya the Gallant", jutsu: "Sage Mode", jp: "仙人モード", user: "Jiraiya", icon: "🧘", colors: ["#ff8787", "#8f1d1d"],
        desc: "Natural energy, gathered with the help of the two elder toad sages.",
        quiz: [
          ["Which village does Jiraiya sneak into?", "The Hidden Rain", "The Hidden Mist", "The Hidden Cloud"],
          ["Who are the two elder toads who fight beside Jiraiya?", "Fukasaku and Shima", "Gamakichi and Gamatatsu", "Gamaken and Gamahiro"],
          ["What does the Akatsuki's leader call himself?", "Pain", "Tobi", "Kakuzu"]
        ] },
      { arc: "Fated Battle Between Brothers", jutsu: "Kirin", jp: "麒麟", user: "Sasuke Uchiha", icon: "🌩️", colors: ["#a5d8ff", "#1c3d6e"],
        desc: "Not chakra lightning but a real thunderbolt, steered down from the storm clouds.",
        quiz: [
          ["What jutsu does Sasuke use to bring down lightning from the sky?", "Kirin", "Chidori Senbon", "Raikiri"],
          ["What shields Itachi as a giant spectral warrior?", "Susanoo", "Kamui", "Izanagi"],
          ["Who tells Sasuke the truth about Itachi afterward?", "Tobi", "Kabuto", "Danzō"]
        ] },
      { arc: "Pain's Assault", jutsu: "Almighty Push", jp: "神羅天征", user: "Pain", icon: "💥", colors: ["#ffa8a8", "#5c1f2e"],
        desc: "The Rinnegan's force of repulsion, strong enough to flatten a village.",
        quiz: [
          ["Where does Naruto learn Sage Mode?", "Mount Myōboku", "Ryūchi Cave", "Shikkotsu Forest"],
          ["Who steps in to protect Naruto when he's pinned down?", "Hinata", "Sakura", "Kakashi"],
          ["What is the name of the man behind Pain?", "Nagato", "Yahiko", "Konan"]
        ] },
      { arc: "Five Kage Summit", jutsu: "Susanoo", jp: "須佐能乎", user: "Sasuke Uchiha", icon: "🛡️", colors: ["#b197fc", "#432874"],
        desc: "A giant warrior of chakra around its user, the Mangekyō's last defense.",
        quiz: [
          ["Where is the summit held?", "The Land of Iron", "The Land of Fire", "The Land of Lightning"],
          ["Who goes to the summit for the Leaf?", "Danzō", "Kakashi", "Shikaku"],
          ["Which Kage loses an arm attacking Sasuke?", "The Raikage", "The Mizukage", "The Tsuchikage"]
        ] },
      { arc: "Fourth Shinobi World War: Countdown", jutsu: "Nine-Tails Chakra Mode", jp: "九尾チャクラモード", user: "Naruto Uzumaki", icon: "🦊", colors: ["#ffc078", "#c2410c"],
        desc: "Naruto takes the Nine-Tails' chakra for himself, and glows with it.",
        quiz: [
          ["Where is Naruto sent to keep him safe?", "Island Turtle", "Mount Myōboku", "The Land of Waves"],
          ["Who helps Naruto learn to control his tailed beast?", "Killer B", "Yamato", "Jiraiya"],
          ["Who appears inside Naruto when he fights the Nine-Tails?", "His mother, Kushina", "Jiraiya", "The Third Hokage"]
        ] },
      { arc: "Fourth Shinobi World War: Confrontation", jutsu: "Impure World Reincarnation", jp: "穢土転生", user: "Kabuto Yakushi", icon: "⚰️", colors: ["#ced4da", "#343a40"],
        desc: "A forbidden jutsu that calls fallen ninja back from the dead to fight.",
        quiz: [
          ["What jutsu does Kabuto use to bring back fallen ninja?", "Impure World Reincarnation", "Reaper Death Seal", "Rinne Rebirth"],
          ["Which reanimated Kage is Gaara's father?", "The Fourth Kazekage", "The Third Raikage", "The Second Mizukage"],
          ["Who stops the reanimated Nagato with Naruto and Killer B?", "Itachi", "Sasuke", "Kakashi"]
        ] },
      { arc: "Fourth Shinobi World War: Climax", jutsu: "Izanami", jp: "イザナミ", user: "Itachi Uchiha", icon: "♾️", colors: ["#ff6b6b", "#3d0b0b"],
        desc: "A loop that only ends when its target accepts who they really are.",
        quiz: [
          ["Who arrives on the battlefield to face the Five Kage?", "Madara Uchiha", "Hashirama Senju", "Nagato"],
          ["Which Uchiha jutsu does Itachi use to stop Kabuto?", "Izanami", "Izanagi", "Tsukuyomi"],
          ["Who is behind Tobi's mask?", "Obito Uchiha", "Madara Uchiha", "Shisui Uchiha"]
        ] },
      { arc: "Birth of the Ten-Tails' Jinchūriki", jutsu: "Eight Inner Gates Formation", jp: "八門遁甲の陣", user: "Might Guy", icon: "🐉", colors: ["#ff922b", "#7a1f00"],
        desc: "All eight gates open at once, for one last, unstoppable kick.",
        quiz: [
          ["Who becomes the Ten-Tails' jinchūriki?", "Obito", "Madara", "Kabuto"],
          ["Who opens all eight gates against Madara?", "Might Guy", "Rock Lee", "Kakashi"],
          ["Who do Naruto and Sasuke meet while they're unconscious?", "The Sage of Six Paths", "Hashirama Senju", "The Toad Sage"]
        ] },
      { arc: "Kaguya Ōtsutsuki Strikes", jutsu: "Six Paths: Chibaku Tensei", jp: "六道・地爆天星", user: "Naruto & Sasuke", icon: "🌑", colors: ["#e9ecef", "#212529"],
        desc: "The Sun and the Moon, sealing together what neither could alone.",
        quiz: [
          ["Who returns through Madara's body?", "Kaguya Ōtsutsuki", "Hagoromo", "Hashirama"],
          ["Where do Naruto and Sasuke have their final battle?", "The Valley of the End", "The Hidden Leaf", "The Land of Iron"],
          ["What sign do Naruto and Sasuke make together at the end?", "The Unison Sign", "The Tiger sign", "The Boar sign"]
        ] }
    ]
  }
};
