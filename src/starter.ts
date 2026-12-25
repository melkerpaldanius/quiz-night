import type { Quiz } from "./types.ts";

// The first option is the key. Rotate the choices once when building each pack.
const packs = [
  [
    "Around the world",
    "#5937DC",
    `Which city sits on two continents?|Istanbul|Lisbon|Jakarta|Cairo
Which country surrounds Lesotho?|South Africa|Kenya|Angola
Which ocean is the largest?|Pacific|Indian|Atlantic|Arctic
What is the capital of Australia?|Canberra|Sydney|Melbourne
Which country has a maple leaf on its flag?|Canada|Austria
Where would you find Machu Picchu?|Peru|Chile|Bolivia
Which river runs through Paris?|Seine|Rhine|Thames
What is the smallest continent by area?|Australia|Europe|Antarctica
Where is Mount Fuji?|Japan|China|Nepal
Which sea lies between Italy and Croatia?|Adriatic|Baltic|Red
Which city is home to the Parthenon?|Athens|Rome|Istanbul
What currency is used in Mexico?|Peso|Real|Euro
Which of these countries is landlocked?|Switzerland|Portugal|Denmark
Which desert spans much of North Africa?|Sahara|Gobi|Atacama
Which country is shaped like a boot?|Italy|Norway|Greece|Egypt`,
  ],
  [
    "Wild things",
    "#007960",
    `How many hearts does an octopus have?|3|1|2|4
Which mammal can truly fly?|Bat|Flying squirrel|Sugar glider
What do giant pandas mainly eat?|Bamboo|Fish|Fruit
Which animal is the largest on Earth?|Blue whale|Elephant|Whale shark
Which bird can fly backwards under its own power?|Hummingbird|Ostrich|Penguin
What is a baby kangaroo called?|Joey|Cub|Kid
Which of these lays eggs?|Platypus|Dolphin|Lion
Which is the fastest land animal?|Cheetah|Lion|Gazelle
How many legs does a spider have?|8|6|10
Which animal has black skin under white fur?|Polar bear|Arctic fox
A group of lions is called a…|Pride|Pod|School
Which of these animals has gills as an adult?|Shark|Whale|Seal
Which is a marsupial?|Koala|Panda|Lemur
What does a caterpillar become after pupation?|Butterfly or moth|Dragonfly|Beetle
Which animal has the longest neck?|Giraffe|Elephant|Camel`,
  ],
  [
    "The tasting menu",
    "#B43C29",
    `What gives pesto alla genovese its green colour?|Basil|Mint|Spinach
What is the main ingredient in hummus?|Chickpeas|Lentils|Potatoes
Which country is the home of paella?|Spain|Portugal|Mexico
What makes bread dough rise in a classic baguette?|Yeast|Salt|Sugar
Which fruit is dried to make a prune?|Plum|Apricot|Grape
Tofu comes from which bean?|Soy|Kidney|Black
Which cheese is traditionally used in tiramisu?|Mascarpone|Feta|Brie
What is the base of guacamole?|Avocado|Peas|Cucumber
Saffron comes from which flower?|Crocus|Rose|Tulip
What kind of food is orzo?|Pasta|Rice|Cheese
Which of these is a legume?|Peanut|Walnut|Almond
What is the main ingredient of a traditional omelette?|Egg|Milk|Flour
Which drink is made with espresso and hot water?|Americano|Cappuccino|Mocha
Which country is famous for kimchi?|South Korea|India|Brazil
Which spice comes from tree bark?|Cinnamon|Nutmeg|Clove`,
  ],
  [
    "Out of this world",
    "#204EB0",
    `Which planet is closest to the Sun?|Mercury|Venus|Mars
How many planets orbit our Sun?|8|7|9
What is the name of our galaxy?|Milky Way|Andromeda|Whirlpool
Which planet has the Great Red Spot?|Jupiter|Mars|Saturn
Who first walked on the Moon?|Neil Armstrong|Buzz Aldrin|Yuri Gagarin
Which planet spins nearly on its side?|Uranus|Earth|Mercury
What is the Sun mostly made of by mass?|Hydrogen|Oxygen|Carbon
What does a light-year measure?|Distance|Time|Brightness
Which planet is hottest on average?|Venus|Mercury|Mars
Which force keeps the Moon in orbit?|Gravity|Magnetism|Friction
Which star is closest to Earth?|Sun|Polaris|Sirius
What was the first artificial Earth satellite?|Sputnik 1|Voyager 1|Apollo 11
Which planet has moons named Phobos and Deimos?|Mars|Jupiter|Neptune
What lies between Mars and Jupiter?|Main asteroid belt|Kuiper belt
Which planet takes longest to orbit the Sun?|Neptune|Uranus|Saturn`,
  ],
  [
    "Music makers",
    "#913698",
    `How many keys are on a standard modern piano?|88|76|96
Which instrument has six strings in its standard form?|Guitar|Violin|Cello
Who composed The Four Seasons?|Vivaldi|Mozart|Bach
Which city did the Beatles come from?|Liverpool|London|Manchester
Which instrument uses a double reed?|Oboe|Flute|Trumpet
What does forte mean?|Loud|Soft|Slow
Which group recorded Dancing Queen?|ABBA|Queen|Fleetwood Mac
What is a group of four musicians called?|Quartet|Trio|Quintet
Which instrument has pedals and strings in a concert orchestra?|Harp|Clarinet|Tuba
What is the speed of music called?|Tempo|Pitch|Harmony
Where did reggae originate?|Jamaica|Cuba|Brazil
Who composed the Moonlight Sonata?|Beethoven|Chopin|Handel
Which of these is a brass instrument?|Trombone|Bassoon|Saxophone
How many semitones make up an octave in equal temperament?|12|8|10
Which singer released the album 1989?|Taylor Swift|Adele|Beyoncé`,
  ],
  [
    "Nordic neighbours",
    "#006983",
    `What is the capital of Finland?|Helsinki|Turku|Tampere
Which Nordic country has no land border with another country?|Iceland|Sweden|Finland
Which country is home to Bergen?|Norway|Denmark|Sweden
What is fika associated with?|Coffee break|Skiing|Swimming
Which of these countries uses the euro?|Finland|Denmark|Norway
What connects Copenhagen and Malmö by road and rail?|Øresund link|Great Belt link
Which country is the birthplace of LEGO?|Denmark|Sweden|Iceland
Which city's old town is Gamla stan?|Stockholm|Oslo|Helsinki
What is Reykjavík famous for using to heat homes?|Geothermal water|Coal|Peat
Which berry is golden orange when ripe?|Cloudberry|Lingonberry|Bilberry
Which country has a blue cross on a white flag?|Finland|Sweden|Iceland
Which Nordic language is closely related to Estonian?|Finnish|Danish|Norwegian
In which city is the Nobel Peace Prize awarded?|Oslo|Stockholm|Copenhagen
Which sea lies between Sweden and the Baltic states?|Baltic Sea|North Sea|Black Sea
Which of these is a Norwegian fjord?|Geirangerfjord|Lake Saimaa|Kattegat`,
  ],
  [
    "The big mix",
    "#5436B8",
    `Which element has the symbol Au?|Gold|Silver|Copper
How many sides does a hexagon have?|6|5|8
Which artist painted The Starry Night?|Vincent van Gogh|Claude Monet|Pablo Picasso
Which sport uses a shuttlecock?|Badminton|Tennis|Squash
What is the square root of 144?|12|14|16
What is the hardest natural mineral on the Mohs scale?|Diamond|Quartz|Topaz
Who wrote Pride and Prejudice?|Jane Austen|Emily Brontë|Virginia Woolf
Which chess piece moves in an L shape?|Knight|Bishop|Rook
What is the largest organ of the human body?|Skin|Liver|Heart
How many rings are in the Olympic symbol?|5|4|6
Which gas makes up most of the air we breathe?|Nitrogen|Oxygen|Carbon dioxide
What does the Roman numeral L stand for?|50|100|500
Which is the longest side of a right triangle?|Hypotenuse|Adjacent leg|Opposite leg
Which colour do blue and yellow paint typically make?|Green|Purple|Orange
How many squares are on a chessboard counting only individual cells?|64|72|100
What is the only even prime number?|2|4|6
Which part of a plant absorbs most water?|Roots|Leaves|Flowers
How many minutes are in three hours?|180|120|240
Which metal is liquid at ordinary room temperature?|Mercury|Iron|Gold
What do you call a word that reads the same backwards?|Palindrome|Anagram|Synonym`,
  ],
];
export const starters: Quiz[] = packs.map(([title, theme, rows], i) => ({
  id: "pack-" + i,
  title,
  theme,
  music: false,
  questions: rows.split("\n").map((line, j) => {
    const [prompt, key, ...options] = line.split("|");
    const index =
      ((j + 1) * 17 + i * 7 + Math.floor(j / 3)) % (options.length + 1);
    options.splice(index, 0, key);
    return {
      prompt,
      options: options.map((text) => ({ text })),
      type: "single",
      correct: [index],
      seconds: 20,
    };
  }),
}));
