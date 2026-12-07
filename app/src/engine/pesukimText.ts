// The Rebbe's 12 Pesukim, ready to use: the Hebrew, how each word sounds
// and what each word means, word for word (the same number of words in each;
// a hyphen joins words that go together, "_" is a word with no English).

export interface PasukText {
  text: string;
  translit: string;
  english: string;
  /** What the whole pasuk means. */
  translation: string;
}

export const TWELVE_PESUKIM: PasukText[] = [
  {
    text: 'תּוֹרָה צִוָּה לָנוּ מֹשֶׁה מוֹרָשָׁה קְהִלַּת יַעֲקֹב',
    translit: 'Torah tzivah lanu Moshe morashah kehilas Yaakov',
    english: 'The-Torah commanded us Moshe is-the-inheritance of-the-congregation of-Yaakov',
    translation: 'The Torah that Moshe commanded us is the inheritance of the congregation of Yaakov.',
  },
  {
    text: 'שְׁמַע יִשְׂרָאֵל ה׳ אֱלֹקֵינוּ ה׳ אֶחָד',
    translit: 'Shema Yisrael Hashem Elokeinu Hashem Echad',
    english: 'Hear O-Israel G-d is-our-G-d G-d is-One',
    translation: 'Hear, O Israel: G-d is our G-d, G-d is One.',
  },
  {
    text: 'בְּכָל דּוֹר וָדוֹר חַיָּב אָדָם לִרְאוֹת אֶת עַצְמוֹ כְּאִלּוּ הוּא יָצָא מִמִּצְרַיִם',
    translit: "Bechol dor vador chayav adam liros es atzmo ke'ilu hu yatza miMitzrayim",
    english: 'In-every generation and-generation must a-person see _ himself as-if he went-out of-Egypt',
    translation: 'In every generation a person must see himself as if he himself went out of Egypt.',
  },
  {
    text: 'כָּל יִשְׂרָאֵל יֵשׁ לָהֶם חֵלֶק לָעוֹלָם הַבָּא שֶׁנֶּאֱמַר וְעַמֵּךְ כֻּלָּם צַדִּיקִים לְעוֹלָם יִירְשׁוּ אָרֶץ נֵצֶר מַטָּעַי מַעֲשֵׂה יָדַי לְהִתְפָּאֵר',
    translit: "Kol Yisrael yesh lahem chelek le'olam haba shene'emar ve'ameich kulam tzaddikim le'olam yirshu aretz netzer mata'ai ma'aseh yadai lehispa'er",
    english:
      'All Israel there-is for-them a-share in-the-World to-Come as-it-says and-your-people are-all righteous forever they-will-inherit the-land the-branch of-My-planting the-work of-My-hands in-which-I-take-pride',
    translation:
      'All Israel have a share in the World to Come, as it says: “Your people are all righteous; they will inherit the land forever. They are the branch of My planting, the work of My hands, in which I take pride.”',
  },
  {
    text: 'כִּי קָרוֹב אֵלֶיךָ הַדָּבָר מְאֹד בְּפִיךָ וּבִלְבָבְךָ לַעֲשֹׂתוֹ',
    translit: "Ki karov eilecha hadavar me'od beficha uvilvavcha la'asoso",
    english: 'For close to-you is-the-thing very in-your-mouth and-in-your-heart to-do-it',
    translation: 'For the thing is very close to you — in your mouth and in your heart — to do it.',
  },
  {
    text: 'וְהִנֵּה ה׳ נִצָּב עָלָיו וּמְלֹא כָל הָאָרֶץ כְּבוֹדוֹ וּמַבִּיט עָלָיו וּבוֹחֵן כְּלָיוֹת וָלֵב אִם עוֹבְדוֹ כָּרָאוּי',
    translit: "Vehinei Hashem nitzav alav umelo chol ha'aretz kevodo umabit alav uvochein kelayos valev im ovdo kara'ui",
    english:
      'And-behold G-d stands over-him and-full is-all the-earth of-His-glory and-He-looks upon-him and-searches his-mind and-heart whether he-serves-Him as-he-should',
    translation:
      'G-d stands over him, the whole world is full of His glory, and He looks upon him and searches his mind and heart, to see if he serves Him as he should.',
  },
  {
    text: 'בְּרֵאשִׁית בָּרָא אֱלֹקִים אֵת הַשָּׁמַיִם וְאֵת הָאָרֶץ',
    translit: "Bereishis bara Elokim es hashamayim ve'es ha'aretz",
    english: 'In-the-beginning created G-d _ the-heavens and the-earth',
    translation: 'In the beginning G-d created the heavens and the earth.',
  },
  {
    text: 'וְשִׁנַּנְתָּם לְבָנֶיךָ וְדִבַּרְתָּ בָּם בְּשִׁבְתְּךָ בְּבֵיתֶךָ וּבְלֶכְתְּךָ בַדֶּרֶךְ וּבְשָׁכְבְּךָ וּבְקוּמֶךָ',
    translit: 'Veshinantam levanecha vedibarta bam beshivtecha beveisecha uvelechtecha vaderech uveshochbecha uvekumecha',
    english: 'And-teach-them to-your-children and-speak of-them when-you-sit in-your-home and-when-you-go on-the-way and-when-you-lie-down and-when-you-rise',
    translation: 'Teach them to your children and speak of them when you sit in your home, when you go on the way, when you lie down and when you rise up.',
  },
  {
    text: 'יָגַעְתִּי וְלֹא מָצָאתִי אַל תַּאֲמִין לֹא יָגַעְתִּי וּמָצָאתִי אַל תַּאֲמִין יָגַעְתִּי וּמָצָאתִי תַּאֲמִין',
    translit: "Yagati velo matzasi al ta'amin lo yagati umatzasi al ta'amin yagati umatzasi ta'amin",
    english: 'I-worked-hard but-did-not succeed don’t believe-it I-did-not work-hard yet-succeeded don’t believe-it I-worked-hard and-succeeded believe-it',
    translation:
      'If someone says “I worked hard but did not succeed,” don’t believe him. “I did not work hard but I succeeded,” don’t believe him. “I worked hard and I succeeded,” believe him!',
  },
  {
    text: 'וְאָהַבְתָּ לְרֵעֲךָ כָּמוֹךָ רַבִּי עֲקִיבָא אוֹמֵר זֶה כְּלָל גָּדוֹל בַּתּוֹרָה',
    translit: "Ve'ahavta lerei'acha kamocha Rabbi Akiva omer zeh klal gadol baTorah",
    english: 'And-love your-fellow as-yourself Rabbi Akiva says this-is a-principle great in-the-Torah',
    translation: 'Love your fellow as yourself. Rabbi Akiva says: this is a great principle of the Torah.',
  },
  {
    text: 'וְזֶה כָּל הָאָדָם וְתַכְלִית בְּרִיאָתוֹ וּבְרִיאַת כָּל הָעוֹלָמוֹת עֶלְיוֹנִים וְתַחְתּוֹנִים לִהְיוֹת לוֹ דִּירָה זוֹ בַּתַּחְתּוֹנִים',
    translit: "Vezeh kol ha'adam vesachlis beri'aso uveri'as kol ha'olamos elyonim vesachtonim lihyos lo dirah zu betachtonim",
    english:
      'And-this-is all-of man and-the-purpose of-his-creation and-the-creation of-all the-worlds upper and-lower to-make for-Him a-home this in-the-lowest-world',
    translation: 'This is the whole purpose of man, and of the creation of all the worlds, upper and lower: to make a home for G-d in this lowest world.',
  },
  {
    text: 'יִשְׂמַח יִשְׂרָאֵל בְּעֹשָׂיו פֵּירוּשׁ שֶׁכָּל מִי שֶׁהוּא מִזֶּרַע יִשְׂרָאֵל יֵשׁ לוֹ לִשְׂמוֹחַ בְּשִׂמְחַת ה׳ אֲשֶׁר שָׂשׂ וְשָׂמֵחַ בְּדִירָתוֹ בַּתַּחְתּוֹנִים',
    translit: "Yismach Yisrael be'osav peirush shekol mi shehu mizera Yisrael yesh lo lismo'ach besimchas Hashem asher sas vesame'ach bedirato betachtonim",
    english:
      'Let-rejoice Israel in-its-Maker this-means that-everyone who is of-the-seed-of Israel there-is for-him to-rejoice in-the-joy-of G-d Who is-glad and-rejoices in-His-home in-the-lowest-world',
    translation:
      'Let Israel rejoice in its Maker: everyone who comes from Israel should share in the joy of G-d, Who rejoices in His home in this lowest world.',
  },
];

/**
 * What words said together mean, in plain English (the Hebrew puts words in
 * another order, so the word meanings one after another don't read well):
 * [first word, the word after the last, meaning], by pasuk. Words put
 * together are shown with the longest of these that fit them.
 */
export const PHRASES: [number, number, string][][] = [
  [
    [0, 2, 'The Torah commanded'],
    [0, 3, 'The Torah commanded us'],
    [0, 4, 'The Torah that Moshe commanded us'],
    [1, 3, 'commanded us'],
    [1, 4, 'that Moshe commanded us'],
    [2, 4, 'Moshe (commanded) us'],
    [3, 5, 'Moshe, is the inheritance'],
    [4, 6, 'is the inheritance of the congregation'],
    [4, 7, 'is the inheritance of the congregation of Yaakov'],
    [5, 7, 'of the congregation of Yaakov'],
  ],
  [
    [0, 2, 'Hear, O Israel'],
    [1, 3, 'O Israel: G-d'],
    [2, 4, 'G-d is our G-d'],
    [2, 6, 'G-d is our G-d, G-d is One'],
    [3, 5, 'is our G-d, G-d'],
    [4, 6, 'G-d is One'],
    [3, 6, 'is our G-d, G-d is One'],
  ],
  [
    [0, 2, 'In every generation'],
    [0, 3, 'In every generation'],
    [1, 3, 'generation after generation'],
    [2, 4, 'and generation, must'],
    [3, 5, 'a person must'],
    [3, 6, 'a person must see'],
    [3, 7, 'a person must see'],
    [4, 6, 'a person (must) see'],
    [4, 8, 'a person (must) see himself'],
    [5, 7, 'see'],
    [5, 8, 'see himself'],
    [6, 8, 'himself'],
    [7, 9, 'himself as if'],
    [8, 10, 'as if he'],
    [8, 11, 'as if he went out'],
    [8, 12, 'as if he went out of Egypt'],
    [9, 11, 'he went out'],
    [9, 12, 'he went out of Egypt'],
    [10, 12, 'went out of Egypt'],
  ],
  [
    [0, 2, 'All Israel'],
    [0, 4, 'All Israel have'],
    [1, 4, 'Israel have'],
    [2, 4, 'have'],
    [2, 5, 'have a share'],
    [3, 5, 'have a share'],
    [4, 7, 'a share in the World to Come'],
    [5, 7, 'in the World to Come'],
    [6, 8, 'to Come, as it says'],
    [8, 10, 'and your people are all'],
    [8, 11, 'and your people are all righteous'],
    [9, 11, 'are all righteous'],
    [11, 13, 'forever they will inherit'],
    [11, 14, 'they will inherit the land forever'],
    [12, 14, 'they will inherit the land'],
    [14, 16, 'the branch of My planting'],
    [16, 18, 'the work of My hands'],
    [16, 19, 'the work of My hands, in which I take pride'],
    [17, 19, 'of My hands, in which I take pride'],
  ],
  [
    [0, 2, 'For it is close'],
    [0, 3, 'For it is close to you'],
    [0, 4, 'For the thing is close to you'],
    [1, 3, 'close to you'],
    [1, 4, 'the thing is close to you'],
    [1, 5, 'the thing is very close to you'],
    [2, 4, 'the thing is (close) to you'],
    [2, 5, 'the thing is very (close) to you'],
    [3, 5, 'the thing is very (close)'],
    [4, 6, 'very, in your mouth'],
    [5, 7, 'in your mouth and in your heart'],
    [5, 8, 'in your mouth and in your heart, to do it'],
    [6, 8, 'and in your heart, to do it'],
  ],
  [
    [0, 2, 'And behold, G-d'],
    [0, 3, 'And behold, G-d stands'],
    [0, 4, 'And behold, G-d stands over him'],
    [1, 3, 'G-d stands'],
    [1, 4, 'G-d stands over him'],
    [2, 4, 'stands over him'],
    [4, 6, 'and all (the earth) is full'],
    [4, 7, 'and all the earth is full'],
    [4, 8, 'and the whole earth is full of His glory'],
    [5, 7, 'all the earth'],
    [5, 8, 'all the earth is full of His glory'],
    [6, 8, 'the earth is full of His glory'],
    [8, 10, 'and He looks upon him'],
    [10, 12, 'and searches his mind'],
    [10, 13, 'and searches his mind and heart'],
    [11, 13, 'his mind and heart'],
    [13, 15, 'whether he serves Him'],
    [13, 16, 'whether he serves Him as he should'],
    [14, 16, 'he serves Him as he should'],
  ],
  [
    [0, 2, 'In the beginning (G-d) created'],
    [0, 3, 'In the beginning G-d created'],
    [0, 4, 'In the beginning G-d created'],
    [1, 3, 'G-d created'],
    [1, 4, 'G-d created'],
    [1, 5, 'G-d created the heavens'],
    [2, 4, 'G-d'],
    [2, 5, 'G-d (created) the heavens'],
    [3, 5, 'the heavens'],
    [3, 7, 'the heavens and the earth'],
    [4, 7, 'the heavens and the earth'],
    [5, 7, 'and the earth'],
  ],
  [
    [0, 2, 'And teach them to your children'],
    [2, 4, 'and speak of them'],
    [4, 6, 'when you sit in your home'],
    [6, 8, 'and when you go on the way'],
    [8, 10, 'and when you lie down and when you rise'],
  ],
  [
    [0, 3, 'I worked hard but did not succeed'],
    [1, 3, 'but did not succeed'],
    [3, 5, 'don’t believe it'],
    [5, 7, 'I did not work hard'],
    [5, 8, 'I did not work hard, yet succeeded'],
    [6, 8, 'work hard, yet succeeded'],
    [8, 10, 'don’t believe it'],
    [10, 12, 'I worked hard and succeeded'],
    [10, 13, 'I worked hard and succeeded, believe it!'],
    [11, 13, 'and succeeded, believe it!'],
  ],
  [
    [0, 2, 'Love your fellow'],
    [0, 3, 'Love your fellow as yourself'],
    [1, 3, 'your fellow as yourself'],
    [3, 5, 'Rabbi Akiva'],
    [3, 6, 'Rabbi Akiva says'],
    [4, 6, 'Akiva says'],
    [6, 8, 'this is a principle'],
    [6, 9, 'this is a great principle'],
    [6, 10, 'this is a great principle of the Torah'],
    [7, 9, 'a great principle'],
    [7, 10, 'a great principle of the Torah'],
    [8, 10, 'great in the Torah'],
  ],
  [
    [0, 3, 'And this is all of man'],
    [1, 3, 'all of man'],
    [3, 5, 'and the purpose of his creation'],
    [5, 7, 'and the creation of all'],
    [5, 8, 'and the creation of all the worlds'],
    [6, 8, 'of all the worlds'],
    [7, 10, 'the worlds, upper and lower'],
    [8, 10, 'upper and lower'],
    [10, 12, 'to make for Him'],
    [10, 13, 'to make Him a home'],
    [11, 13, 'a home for Him'],
    [12, 14, 'this home'],
    [12, 15, 'this home in the lowest world'],
    [13, 15, 'this (home) in the lowest world'],
    [11, 15, 'this home for Him in the lowest world'],
    [10, 14, 'to make Him this home'],
  ],
  [
    [0, 2, 'Let Israel rejoice'],
    [0, 3, 'Let Israel rejoice in its Maker'],
    [1, 3, 'Israel (rejoices) in its Maker'],
    [4, 6, 'that everyone who'],
    [4, 7, 'that everyone who is'],
    [5, 7, 'who is'],
    [6, 9, 'is of the seed of Israel'],
    [7, 9, 'of the seed of Israel'],
    [9, 11, 'should'],
    [9, 12, 'should rejoice'],
    [10, 12, 'should rejoice'],
    [11, 14, 'rejoice in the joy of G-d'],
    [12, 14, 'in the joy of G-d'],
    [14, 16, 'Who is glad'],
    [14, 17, 'Who is glad and rejoices'],
    [15, 17, 'is glad and rejoices'],
    [17, 19, 'in His home in the lowest world'],
    [16, 19, 'and rejoices in His home in the lowest world'],
  ],
];

/** The word meanings earlier versions filled in (saved events are moved to today's). */
export const OLD_ENGLISH: string[] = [
  'The-Torah commanded to-us Moshe, an-inheritance of-the-congregation-of Yaakov.',
  'Hear, O-Israel: G-d is-our-G-d, G-d is-One.',
  'In-every generation and-generation is-obligated a-person to-see _ himself as-if he went-out from-Egypt.',
  'All Israel there-is to-them a-share in-the-World to-Come, as-it-says: and-your-people are-all righteous, forever they-will-inherit the-land, the-branch of-My-planting, the-work of-My-hands in-which-I-take-pride.',
  'For close to-you is-the-thing very, in-your-mouth and-in-your-heart, to-do-it.',
  'And-behold G-d stands over-him, and-full is-all the-earth of-His-glory, and-He-looks upon-him, and-searches his-mind and-heart, whether he-serves-Him as-is-fitting.',
  'In-the-beginning created G-d _ the-heavens and the-earth.',
  'And-you-shall-teach-them to-your-children and-speak of-them, when-you-sit in-your-home, and-when-you-go on-the-way, and-when-you-lie-down and-when-you-rise.',
  'I-worked-hard and-did-not succeed, don’t believe-it, I-did-not work-hard and-succeeded, don’t believe-it, I-worked-hard and-succeeded, believe-it!',
  'And-you-shall-love your-fellow as-yourself, Rabbi Akiva says: this-is a-principle great in-the-Torah.',
  'And-this-is all-of man, and-the-purpose of-his-creation and-the-creation of-all the-worlds, upper and-lower: to-make for-Him a-home this in-the-lowest-world.',
  'Let-rejoice Israel in-its-Maker; this-means, that-everyone who is of-the-children-of Israel, it-is-for him to-rejoice in-the-joy-of G-d, Who is-glad and-rejoices in-His-home in-this-lowest-world.',
];

/**
 * What each pasuk means, a short run of words at a time, in proper English
 * (the Hebrew puts words in another order, and some words, like אֶת, have
 * no English of their own): [first word, the word after the last, meaning].
 * The runs cover every word, in order. The bar shows the run being said.
 */
export const SENSE: [number, number, string][][] = [
  [
    [0, 4, 'The Torah that Moshe commanded us'],
    [4, 5, 'is the inheritance'],
    [5, 7, 'of the congregation of Yaakov.'],
  ],
  [
    [0, 2, 'Hear, O Israel:'],
    [2, 4, 'G-d is our G-d,'],
    [4, 6, 'G-d is One.'],
  ],
  [
    [0, 3, 'In every generation'],
    [3, 5, 'a person must'],
    [5, 8, 'see himself'],
    [8, 12, 'as if he went out of Egypt.'],
  ],
  [
    [0, 2, 'All Israel'],
    [2, 5, 'have a share'],
    [5, 7, 'in the World to Come,'],
    [7, 8, 'as it says:'],
    [8, 11, '“Your people are all righteous;'],
    [11, 14, 'they will inherit the land forever.'],
    [14, 16, 'They are the branch of My planting,'],
    [16, 18, 'the work of My hands,'],
    [18, 19, 'in which I take pride.”'],
  ],
  [
    [0, 5, 'For the thing is very close to you:'],
    [5, 7, 'in your mouth and in your heart,'],
    [7, 8, 'so that you can do it.'],
  ],
  [
    [0, 4, 'And behold, G-d stands over him,'],
    [4, 8, 'and the whole world is full of His glory,'],
    [8, 10, 'and He looks at him'],
    [10, 13, 'and searches his mind and heart'],
    [13, 16, 'to see if he serves Him as he should.'],
  ],
  [
    [0, 3, 'In the beginning G-d created'],
    [3, 7, 'the heavens and the earth.'],
  ],
  [
    [0, 2, 'Teach them to your children'],
    [2, 4, 'and speak of them'],
    [4, 6, 'when you sit in your home,'],
    [6, 8, 'when you go on the way,'],
    [8, 9, 'when you lie down,'],
    [9, 10, 'and when you get up.'],
  ],
  [
    [0, 3, '“I worked hard but did not succeed”:'],
    [3, 5, 'don’t believe it.'],
    [5, 8, '“I did not work hard, yet I succeeded”:'],
    [8, 10, 'don’t believe it.'],
    [10, 12, '“I worked hard and I succeeded”:'],
    [12, 13, 'believe it!'],
  ],
  [
    [0, 3, 'Love your fellow as yourself.'],
    [3, 6, 'Rabbi Akiva says:'],
    [6, 10, 'This is a great principle of the Torah.'],
  ],
  [
    [0, 3, 'And this is the whole of man,'],
    [3, 5, 'and the purpose of his creation'],
    [5, 8, 'and of the creation of all the worlds,'],
    [8, 10, 'upper and lower:'],
    [10, 13, 'for G-d to have a home'],
    [13, 15, 'here, in the lowest world.'],
  ],
  [
    [0, 3, 'Let Israel rejoice in its Maker.'],
    [3, 4, 'This means:'],
    [4, 9, 'everyone who comes from Israel'],
    [9, 12, 'should rejoice'],
    [12, 14, 'in the joy of G-d,'],
    [14, 17, 'Who is happy and rejoices'],
    [17, 19, 'in His home in the lowest world.'],
  ],
];
