// The exercise bank: vocabulary and sentences of the Mandarin course (发展汉语 lessons 1–9, the
// teacher's notes and the class homework), rewritten into new items in the style of the mid-term
// exam. Authored for this app (MIT), not derived from CC-CEDICT.
//
// Rules checked by bank.test.ts: vocabulary pinyin agrees with pinyin-pro; every fill-in set has
// one blank per sentence and distinct answers; reorder alternatives use the same words; every
// dialogue answer contains its given word.
import {
  BLANK,
  type DialogueItem,
  type EndMark,
  type ExerciseBank,
  type FillBlankSet,
  type ReorderItem,
  type VocabWord,
} from './types.ts';

const LESSONS = [
  { id: 'intro', title: 'L1–4 · Introductions' },
  { id: 'family', title: 'L5 · Family & jobs' },
  { id: 'shopping', title: 'L6 · Shopping & money' },
  { id: 'places', title: 'L7 · Places & directions' },
  { id: 'campus', title: 'L7 · Campus & sports' },
  { id: 'dates', title: 'L8 · Dates & plans' },
  { id: 'routine', title: 'L9 · Time & daily routine' },
] as const;

type LessonId = (typeof LESSONS)[number]['id'];

/** `hanzi|pinyin|meaning` rows, one per line, so the lists stay readable. */
function words(lesson: LessonId, rows: string): VocabWord[] {
  return rows
    .trim()
    .split('\n')
    .map((row) => {
      const [hanzi = '', pinyin = '', meaning = ''] = row.split('|').map((cell) => cell.trim());
      return { lesson, hanzi, pinyin, meaning };
    });
}

/** A fill-in set from `sentence=answer` strings; the gap is written `__`. */
function fill(id: string, lesson: LessonId, rows: readonly string[]): FillBlankSet {
  const sentences = rows.map((row) => {
    const at = row.lastIndexOf('=');
    return { text: row.slice(0, at).replace('__', BLANK), answer: row.slice(at + 1) };
  });
  return { id, lesson, sentences };
}

/**
 * A reorder item from the model sentence with its words separated by spaces and its final mark
 * (`我 不 是 中国人。`); alternatives are written the same way, without the mark.
 */
function reorder(
  id: string,
  lesson: LessonId,
  sentence: string,
  meaning: string,
  alternatives: readonly string[] = [],
): ReorderItem {
  const end = sentence.slice(-1) as EndMark;
  const split = (text: string) => text.split(' ').filter((w) => w !== '');
  const item = { id, lesson, words: split(sentence.slice(0, -1)), end, meaning };
  return alternatives.length > 0 ? { ...item, alternatives: alternatives.map(split) } : item;
}

/** A dialogue from lines written `A 你__？` / `B 我学习汉语。`; the gap is written `__`. */
function dialogue(
  id: string,
  lesson: LessonId,
  lines: readonly string[],
  given: string,
  answers: readonly string[],
): DialogueItem {
  return {
    id,
    lesson,
    lines: lines.map((line) => ({
      speaker: line.startsWith('B') ? 'B' : 'A',
      text: line.slice(2).replace('__', BLANK),
    })),
    given,
    answers,
  };
}

const VOCAB: readonly VocabWord[] = [
  ...words(
    'intro',
    `
你好|nǐ hǎo|hello
您|nín|you (polite)
早上好|zǎoshang hǎo|good morning
留学生|liúxuéshēng|international student
同学|tóngxué|classmate
朋友|péngyou|friend
老师|lǎoshī|teacher
学生|xuésheng|student
学习|xuéxí|to study
上课|shàngkè|to attend class
下课|xiàkè|class is over
一起|yìqǐ|together
汉语|Hànyǔ|Chinese (language)
汉字|Hànzì|Chinese character
英语|Yīngyǔ|English (language)
法语|Fǎyǔ|French (language)
中国|Zhōngguó|China
西班牙|Xībānyá|Spain
法国人|Fǎguórén|French person
日本人|Rìběnrén|Japanese person
韩国人|Hánguórén|Korean person
德国人|Déguórén|German person
意大利|Yìdàlì|Italy
名字|míngzi|name
贵姓|guìxìng|(polite) your surname
姓|xìng|to be surnamed
请问|qǐngwèn|excuse me, may I ask
认识|rènshi|to know (someone)
很|hěn|very
高兴|gāoxìng|glad
会|huì|can; know how to
什么|shénme|what
谁|shéi|who
哪|nǎ|which
喜欢|xǐhuan|to like
说|shuō|to speak
叫|jiào|to be called
也|yě|also
北京|Běijīng|Beijing
杭州|Hángzhōu|Hangzhou
`,
  ),
  ...words(
    'family',
    `
家|jiā|family; home
爸爸|bàba|dad
妈妈|māma|mum
哥哥|gēge|older brother
姐姐|jiějie|older sister
弟弟|dìdi|younger brother
妹妹|mèimei|younger sister
和|hé|and
都|dōu|all; both
几|jǐ|how many (small number)
口|kǒu|measure word for family members
岁|suì|years old
工作|gōngzuò|work; to work
做|zuò|to do
律师|lǜshī|lawyer
医生|yīshēng|doctor
职员|zhíyuán|office worker
大学生|dàxuéshēng|university student
研究生|yánjiūshēng|graduate student
班|bān|class
多少|duōshao|how many; how much
两|liǎng|two (before a measure word)
没有|méiyǒu|not have; there is no
美国人|Měiguórén|American
狗|gǒu|dog
`,
  ),
  ...words(
    'shopping',
    `
想|xiǎng|to want to; would like
买|mǎi|to buy
要|yào|to want
喝|hē|to drink
电脑|diànnǎo|computer
电话|diànhuà|telephone
块|kuài|yuan (spoken)
毛|máo|0.1 yuan (spoken)
钱|qián|money
人民币|rénmínbì|renminbi
欧元|ōuyuán|euro
一共|yígòng|in total
面包|miànbāo|bread
蛋糕|dàngāo|cake
米饭|mǐfàn|cooked rice
牛奶|niúnǎi|milk
啤酒|píjiǔ|beer
苹果|píngguǒ|apple
香蕉|xiāngjiāo|banana
草莓|cǎoméi|strawberry
词典|cídiǎn|dictionary
需要|xūyào|to need
不客气|búkèqi|you're welcome
谢谢|xièxie|thank you
斤|jīn|half a kilo
台|tái|measure word for machines
杯|bēi|cup (measure word)
瓶|píng|bottle (measure word)
碗|wǎn|bowl (measure word)
可乐|kělè|cola
再|zài|again; in addition
种|zhǒng|kind; type
咖啡|kāfēi|coffee
`,
  ),
  ...words(
    'places',
    `
图书馆|túshūguǎn|library
教学楼|jiàoxuélóu|teaching building
教室|jiàoshì|classroom
宿舍|sùshè|dormitory
食堂|shítáng|canteen
银行|yínháng|bank
超市|chāoshì|supermarket
商店|shāngdiàn|shop
卫生间|wèishēngjiān|toilet
饭馆|fànguǎn|restaurant
酒吧|jiǔbā|bar
体育馆|tǐyùguǎn|gym; sports hall
哪儿|nǎr|where
这儿|zhèr|here
那儿|nàr|there
知道|zhīdào|to know
没关系|méi guānxi|it doesn't matter
旁边|pángbiān|beside
前边|qiánbian|in front
里边|lǐbian|inside
上边|shàngbian|on top
东边|dōngbian|east side
西边|xībian|west side
南边|nánbian|south side
北边|běibian|north side
地方|dìfang|place
东西|dōngxi|thing; stuff
手机|shǒujī|mobile phone
跟|gēn|with
还|hái|also; still
贵|guì|expensive
看|kàn|to look
去|qù|to go
桌子|zhuōzi|desk; table
键盘|jiànpán|keyboard
鼠标|shǔbiāo|mouse
耳机|ěrjī|headphones
`,
  ),
  ...words(
    'campus',
    `
足球场|zúqiúchǎng|football pitch
篮球场|lánqiúchǎng|basketball court
网球场|wǎngqiúchǎng|tennis court
游泳馆|yóuyǒngguǎn|swimming pool
游泳|yóuyǒng|to swim
打篮球|dǎ lánqiú|to play basketball
踢足球|tī zúqiú|to play football
打羽毛球|dǎ yǔmáoqiú|to play badminton
乒乓球|pīngpāngqiú|table tennis
每天|měitiān|every day
经常|jīngcháng|often
水果店|shuǐguǒdiàn|fruit shop
水果|shuǐguǒ|fruit
健身房|jiànshēnfáng|gym
运动场|yùndòngchǎng|sports ground
咖啡店|kāfēidiàn|coffee shop
洗衣房|xǐyīfáng|laundry room
音乐厅|yīnyuètīng|concert hall
快递站|kuàidìzhàn|parcel station
实验室|shíyànshì|laboratory
负一楼|fù yī lóu|basement (floor -1)
楼|lóu|building; floor
门|mén|gate; door
`,
  ),
  ...words(
    'dates',
    `
今天|jīntiān|today
明天|míngtiān|tomorrow
昨天|zuótiān|yesterday
去年|qùnián|last year
今年|jīnnián|this year
明年|míngnián|next year
星期|xīngqī|week
月|yuè|month
号|hào|day of the month
什么时候|shénme shíhou|when
时间|shíjiān|time
生日|shēngrì|birthday
快乐|kuàilè|happy
礼物|lǐwù|gift
祝|zhù|to wish
请|qǐng|to invite; please
准备|zhǔnbèi|to plan to; to prepare
以后|yǐhòu|after
吃饭|chīfàn|to eat
怎么样|zěnmeyàng|how about it?
没问题|méi wèntí|no problem
回国|huíguó|to go back to one's country
考试|kǎoshì|exam
爬山|páshān|to go hiking
本|běn|measure word for books
支|zhī|measure word for pens
笔|bǐ|pen
书|shū|book
问题|wèntí|question; problem
中文|Zhōngwén|Chinese
女朋友|nǚpéngyou|girlfriend
对|duì|right; correct
以前|yǐqián|before
年|nián|year
日|rì|day (written)
周|zhōu|week
出生|chūshēng|to be born
寒假|hánjià|winter holiday
第一次|dì yī cì|the first time
大家|dàjiā|everyone
行|xíng|OK; all right
不行|bù xíng|no; not OK
太好了|tài hǎo le|great!
吧|ba|(suggestion particle)
上海|Shànghǎi|Shanghai
蜡烛|làzhú|candle
红包|hóngbāo|red envelope (money gift)
`,
  ),
  ...words(
    'routine',
    `
现在|xiànzài|now
凌晨|língchén|small hours (before dawn)
早上|zǎoshang|early morning
上午|shàngwǔ|morning
中午|zhōngwǔ|noon
下午|xiàwǔ|afternoon
晚上|wǎnshang|evening
点|diǎn|o'clock
分|fēn|minute
半|bàn|half
刻|kè|quarter (of an hour)
差|chà|to (before the hour)
起床|qǐchuáng|to get up
洗澡|xǐzǎo|to shower
洗衣服|xǐ yīfu|to do the laundry
睡觉|shuìjiào|to sleep
休息|xiūxi|to rest
先|xiān|first
然后|ránhòu|then
开始|kāishǐ|to start
常常|chángcháng|often
有时候|yǒu shíhou|sometimes
早饭|zǎofàn|breakfast
午饭|wǔfàn|lunch
晚饭|wǎnfàn|dinner
午休|wǔxiū|midday nap
上网|shàngwǎng|to go online
看电视|kàn diànshì|to watch TV
看电影|kàn diànyǐng|to watch a film
写作业|xiě zuòyè|to do homework
安排|ānpái|plan; arrangement
见面|jiànmiàn|to meet
开门|kāimén|to open
关门|guānmén|to close
再见|zàijiàn|goodbye
周末|zhōumò|weekend
星期六|xīngqīliù|Saturday
星期天|xīngqītiān|Sunday
动物园|dòngwùyuán|zoo
熊猫|xióngmāo|panda
早午饭|zǎowǔfàn|brunch
下午茶|xiàwǔchá|afternoon tea
洗手|xǐ shǒu|to wash one's hands
洗脸|xǐ liǎn|to wash one's face
运动|yùndòng|to do sport; exercise
看书|kàn shū|to read (books)
小说|xiǎoshuō|novel
比赛|bǐsài|match; competition
作业|zuòyè|homework
课|kè|class; lesson
每|měi|every
每年|měi nián|every year
每个人|měi ge rén|everyone
上周|shàng zhōu|last week
下周|xià zhōu|next week
上个月|shàng ge yuè|last month
下个月|xià ge yuè|next month
零|líng|zero
见|jiàn|to see; to meet
事|shì|matter; thing (to do)
旅游|lǚyóu|to travel
商场|shāngchǎng|shopping mall
饭店|fàndiàn|restaurant; hotel
市中心|shì zhōngxīn|city centre
滑雪|huáxuě|to ski
网球|wǎngqiú|tennis
马德里|Mǎdélǐ|Madrid
伦敦|Lúndūn|London
纽约|Niǔyuē|New York
`,
  ),
  ...words(
    'dates',
    `
来|lái|to come
好啊|hǎo a|sure; great
`,
  ),
  ...words(
    'routine',
    `
喂|wèi|hello (on the phone)
电视|diànshì|television
看小说|kàn xiǎoshuō|to read novels
喝下午茶|hē xiàwǔchá|to have afternoon tea
这周|zhè zhōu|this week
每周|měi zhōu|every week
`,
  ),
];

const FILL: readonly FillBlankSet[] = [
  fill('intro-1', 'intro', [
    '你__什么名字？=叫',
    '他__哪国人？=是',
    '我是学生，他__是学生。=也',
    '你学习__？=什么',
    '你是留学生__？=吗',
    '我们__上汉语课。=一起',
  ]),
  fill('intro-2', 'intro', [
    '他是__？他是我的同学。=谁',
    '你是__国人？=哪',
    '我叫林娜，你__？=呢',
    '我__是老师，我是学生。=不',
    '他说西班牙语__英语。=和',
    '我__杭州。=喜欢',
  ]),
  fill('intro-3', 'intro', [
    '__，你叫什么名字？=请问',
    '__你很高兴。=认识',
    '认识你，我也很__。=高兴',
    '我的汉语__好。=很',
    '你__说汉语吗？=会',
    '老师，__贵姓？=您',
  ]),
  fill('family-1', 'family', [
    '你家有__口人？=几',
    '我家有四__人。=口',
    '爸爸、妈妈、哥哥__我。=和',
    '我爸爸妈妈__是医生。=都',
    '你爸爸__什么工作？=做',
    '我妈妈__律师。=是',
  ]),
  fill('family-2', 'family', [
    '你们班有__学生？=多少',
    '我有__个姐姐。=两',
    '我们班__美国人。=没有',
    '我爸爸在北京工作，我哥哥__在北京工作。=也',
    '你有几__哥哥？=个',
    '你们的老师是__？=谁',
  ]),
  fill('family-3', 'family', [
    '你妹妹几__？=岁',
    '我有一个哥哥和一个__。=弟弟',
    '她不是大学生，她是__。=研究生',
    '我家有一__狗。=只',
    '我__妹妹。=没有',
  ]),
  fill('shopping-1', 'shopping', [
    '我要面包，多少钱一__？=个',
    '苹果多少钱一__？=斤',
    '这种电脑多少钱一__？=台',
    '我要一__咖啡。=杯',
    '我想买一__词典。=本',
    '我要两__笔。=支',
  ]),
  fill('shopping-2', 'shopping', [
    'A：谢谢！ B：__。=不客气',
    '我__买一台电脑。=想',
    '你__什么？我要一个面包。=要',
    '两个面包，一杯可乐，__多少钱？=一共',
    '我要两个面包，__要一杯可乐。=再',
    '这个苹果__？=多少钱',
  ]),
  fill('shopping-3', 'shopping', [
    '我要两__米饭。=碗',
    '我要一__啤酒。=瓶',
    '蛋糕多少钱一__？=块',
    '你要__什么？我要喝可乐。=喝',
    '这个手机三千块__。=人民币',
  ]),
  fill('places-1', 'places', [
    '请问，图书馆在__？=哪儿',
    '我__超市买东西。=去',
    '你__我一起去吧。=跟',
    '我要买一个面包，__要一瓶水。=还',
    '我们去饭馆吃饭__。=吧',
    '银行__教学楼旁边。=在',
  ]),
  fill('places-2', 'places', [
    '你__体育馆在哪儿吗？=知道',
    '图书馆在教学楼__。=旁边',
    '这个手机__贵了。=太',
    '这儿是什么__？=地方',
    '我去超市买__。=东西',
    '前边有一个超市，你看，就在__。=那儿',
  ]),
  fill('places-3', 'places', [
    '我__桌子上边有一个键盘。=的',
    '我的桌子__有一个鼠标。=上边',
    '桌子上边有一__电脑。=台',
    '桌子上边有一__耳机。=副',
    '我的桌子上边__一个魔方。=有',
  ]),
  fill('places-4', 'places', [
    '北京在中国__。=北边',
    '杭州在上海旁边，在中国__。=东边',
    '__早饭七点开门，九点关门。=食堂',
    '我们在__上课。=教室',
    '这是我的__，我在这儿睡觉。=宿舍',
  ]),
  fill('campus-1', 'campus', [
    '我每天去__游泳。=游泳馆',
    '我周三去__打篮球。=篮球场',
    '我经常去__学习。=图书馆',
    '我去__买水果。=水果店',
    '我经常去__踢足球。=足球场',
  ]),
  fill('campus-2', 'campus', [
    '健身房在__？=几楼',
    '超市在D11的__。=负一楼',
    '我去__洗衣服。=洗衣房',
    '我常常去羽毛球场__羽毛球。=打',
    '我经常去足球场__足球。=踢',
  ]),
  fill('dates-1', 'dates', [
    '今天__？今天17号。=几号',
    '今天__？今天星期二。=星期几',
    '__你生日快乐！=祝',
    '下课以后，我__你吃饭，怎么样？=请',
    '这个星期天我__去超市买东西。=准备',
    '这是__手机？=谁的',
  ]),
  fill('dates-2', 'dates', [
    '我有三__中文书。=本',
    '我要买两__笔。=支',
    '我们一起去吃饭，__？=怎么样',
    '下课__，我们去吃饭。=以后',
    '这是你的汉语书，__吗？=对',
    '我的__是12月20号。=生日',
  ]),
  fill('dates-3', 'dates', [
    '今天是23号，__是24号。=明天',
    '今天是23号，__是22号。=昨天',
    '今天晚上你有__吗？=时间',
    '你__回国？=什么时候',
    'A：我们一起去吧！ B：好，__。=没问题',
    '我准备一月__。=回国',
  ]),
  fill('dates-4', 'dates', [
    '来中国__，你在哪儿？=以前',
    '你几几年__？=出生',
    '明天是林娜的生日，__准备一起请她吃饭。=大家',
    '你__一次来中国是几几年？=第',
    'A：周五我们一起踢足球，怎么样？ B：__，我没有时间。=不行',
  ]),
  fill('routine-1', 'routine', [
    '我早上七点__，然后吃早饭。=起床',
    '晚上十一点，我__。=睡觉',
    '星期六早上我起床，__去上海。=然后',
    '下午两__，我去外滩。=点',
    '上午十点__，我去动物园。=半',
    '中午十二点，我__饭馆吃午饭。=在',
  ]),
  fill('routine-2', 'routine', [
    '我__去图书馆，有时候去运动。=有时候',
    '电影几点__？=开始',
    '起床以后我__洗澡，然后吃早饭。=先',
    '我__都喝咖啡。=每天',
    '银行下午五点__。=关门',
    '你__去图书馆学习吗？=常常',
  ]),
  fill('routine-3', 'routine', [
    '__几点？=现在',
    '7:30 = 七点__。=半',
    '4:15 = 四点__。=一刻',
    '7:45 = __一刻八点。=差',
    '4:00 am = __四点。=凌晨',
  ]),
  fill('routine-4', 'routine', [
    '__，你好！我是崔浩。=喂',
    '今天晚上你有时间吗？有时间，什么__？=事',
    '我__个月都去上海。=每',
    '__个月是一月，这个月是十二月。=下',
    '8:08 = 八点__八。=零',
    '周末我常常去__买东西。=商场',
  ]),
  fill('dates-5', 'dates', [
    '你__？我二十四岁。=多少岁',
    '我__在西班牙，今年在中国。=去年',
    '今年是2026年，__是2027年。=明年',
    '__，我没有时间。=不行',
    '今天是我的生日，我请你吃__。=蛋糕',
  ]),
  fill('routine-5', 'routine', [
    '起床以后，我先__，然后吃早饭。=洗脸',
    '我的中国朋友请我去杭州__。=旅游',
    '我去网吧__。=上网',
    '我每天都__，常常踢足球。=运动',
  ]),
  fill('routine-6', 'routine', [
    '今天是12月14号，__是11月。=上个月',
    '今天是12月14号，__是1月。=下个月',
    '我__都去滑雪。=每年',
    '我们__考试，我要准备。=下周',
  ]),
];

const REORDER: readonly ReorderItem[] = [
  reorder('intro-1', 'intro', '我 不 是 中国人。', 'I am not Chinese.'),
  reorder('intro-2', 'intro', '他 是 我的 同学。', 'He is my classmate.'),
  reorder('intro-3', 'intro', '你们 一起 上 汉语课 吗？', 'Do you have Chinese class together?'),
  reorder('intro-4', 'intro', '他 说 西班牙语 和 英语。', 'He speaks Spanish and English.', [
    '他 说 英语 和 西班牙语',
  ]),
  reorder('intro-5', 'intro', '你 叫 什么 名字？', 'What is your name?'),
  reorder('intro-6', 'intro', '他 也 是 法国人。', 'He is French too.'),
  reorder('intro-7', 'intro', '我 不 喜欢 咖啡。', "I don't like coffee."),
  reorder('intro-8', 'intro', '认识 你 很 高兴。', 'Nice to meet you.', ['很 高兴 认识 你']),
  reorder('intro-9', 'intro', '我 在 杭州 学习。', 'I study in Hangzhou.'),
  reorder('intro-10', 'intro', '我 会 说 汉语。', 'I can speak Chinese.'),
  reorder('family-1', 'family', '我家 有 四 口 人。', 'There are four people in my family.'),
  reorder('family-2', 'family', '我爸爸妈妈 都 是 医生。', 'My dad and mum are both doctors.'),
  reorder('family-3', 'family', '你们班 有 多少个 学生？', 'How many students are in your class?'),
  reorder('family-4', 'family', '我 有 两个 姐姐。', 'I have two older sisters.'),
  reorder('family-5', 'family', '你爸爸 做 什么 工作？', 'What does your dad do?'),
  reorder('family-6', 'family', '我们班 没有 美国人。', 'There are no Americans in our class.'),
  reorder(
    'family-7',
    'family',
    '我 有 一个哥哥 和 一个弟弟。',
    'I have an older and a younger brother.',
    ['我 有 一个弟弟 和 一个哥哥'],
  ),
  reorder('family-8', 'family', '你妹妹 今年 几 岁？', 'How old is your younger sister?'),
  reorder('shopping-1', 'shopping', '我 想 买 一台 电脑。', 'I would like to buy a computer.'),
  reorder('shopping-2', 'shopping', '苹果 多少钱 一斤？', 'How much is half a kilo of apples?'),
  reorder('shopping-3', 'shopping', '一共 多少 钱？', 'How much is it in total?'),
  reorder('shopping-4', 'shopping', '我 再 要 一杯 咖啡。', 'I also want a cup of coffee.'),
  reorder(
    'shopping-5',
    'shopping',
    '这种 电脑 多少钱 一台？',
    'How much is this kind of computer?',
  ),
  reorder('shopping-6', 'shopping', '他 需要 买 面包。', 'He needs to buy bread.'),
  reorder('shopping-7', 'shopping', '我 要 两碗 米饭。', 'I want two bowls of rice.'),
  reorder('shopping-8', 'shopping', '香蕉 多少钱 一斤？', 'How much is half a kilo of bananas?'),
  reorder('places-1', 'places', '你 知道 体育馆 在 哪儿 吗？', 'Do you know where the gym is?'),
  reorder(
    'places-2',
    'places',
    '图书馆 在 教学楼 旁边。',
    'The library is next to the teaching building.',
  ),
  reorder('places-3', 'places', '这个楼 里边 有 卫生间。', 'There is a toilet in this building.'),
  reorder('places-4', 'places', '前边 有 一个 超市。', 'There is a supermarket ahead.'),
  reorder('places-5', 'places', '我们 去 饭馆 吃饭 吧。', "Let's go to the restaurant to eat."),
  reorder('places-6', 'places', '我 跟 朋友 一起 学 法语。', 'I study French with a friend.'),
  reorder('places-7', 'places', '这个 手机 太贵 了。', 'This phone is too expensive.'),
  reorder('places-8', 'places', '你爸爸 在 哪儿 工作？', 'Where does your dad work?'),
  reorder('places-9', 'places', '他 还 想 去 北京。', 'He also wants to go to Beijing.'),
  reorder('places-10', 'places', '我的 桌子上边 有 一台 电脑。', 'There is a computer on my desk.'),
  reorder('places-11', 'places', '北京 在 中国 北边。', 'Beijing is in the north of China.'),
  reorder('places-12', 'places', '我 去 食堂 吃 早饭。', 'I go to the canteen for breakfast.'),
  reorder(
    'campus-1',
    'campus',
    '我 每天 去 游泳馆 游泳。',
    'I go swimming at the pool every day.',
    ['每天 我 去 游泳馆 游泳'],
  ),
  reorder('campus-2', 'campus', '我 经常 去 图书馆 学习。', 'I often go to the library to study.'),
  reorder(
    'campus-3',
    'campus',
    '北门 旁边 有 篮球场。',
    'There are basketball courts by the north gate.',
  ),
  reorder('campus-4', 'campus', '健身房 在 几楼？', 'Which floor is the gym on?'),
  reorder('campus-5', 'campus', '我们 在 哪个 楼 上课？', 'Which building do we have class in?'),
  reorder('campus-6', 'campus', '超市 在 负一楼。', 'The supermarket is on floor -1.'),
  reorder('dates-1', 'dates', '今天 是 2026年 12月 23号。', 'Today is 23 December 2026.'),
  reorder('dates-2', 'dates', '我 要 买 一本书 和 两支笔。', 'I want to buy a book and two pens.', [
    '我 要 买 两支笔 和 一本书',
  ]),
  reorder('dates-3', 'dates', '我 请 你 吃饭。', "I'll treat you to a meal."),
  reorder('dates-4', 'dates', '你 准备 买 什么 礼物？', 'What gift are you planning to buy?'),
  reorder('dates-5', 'dates', '我 有 一个 问题。', 'I have a question.'),
  reorder(
    'dates-6',
    'dates',
    '我们 下课以后 一起 去 吃饭 怎么样？',
    'How about we go and eat together after class?',
    ['下课以后 我们 一起 去 吃饭 怎么样'],
  ),
  reorder('dates-7', 'dates', '这 是 谁的 书？', 'Whose book is this?'),
  reorder('dates-8', 'dates', '你 什么时候 回国？', 'When are you going back home?'),
  reorder('dates-9', 'dates', '今天晚上 你 有 时间 吗？', 'Are you free tonight?', [
    '你 今天晚上 有 时间 吗',
  ]),
  reorder('dates-10', 'dates', '我们 周末 去 爬山 吧。', "Let's go hiking at the weekend.", [
    '周末 我们 去 爬山 吧',
  ]),
  reorder(
    'dates-11',
    'dates',
    '来中国以前 你 在 哪儿？',
    'Where were you before coming to China?',
    ['你 来中国以前 在 哪儿'],
  ),
  reorder('dates-12', 'dates', '你 是 几几年 出生 的？', 'What year were you born?'),
  reorder('routine-1', 'routine', '我 早上七点 起床。', 'I get up at seven in the morning.', [
    '早上七点 我 起床',
  ]),
  reorder(
    'routine-2',
    'routine',
    '中午十二点 我 在 饭馆 吃 午饭。',
    'At noon I have lunch at a restaurant.',
    ['我 中午十二点 在 饭馆 吃 午饭'],
  ),
  reorder('routine-3', 'routine', '星期天 我 去 动物园。', 'On Sunday I go to the zoo.', [
    '我 星期天 去 动物园',
  ]),
  reorder('routine-4', 'routine', '我 七点半 吃 早饭。', 'I have breakfast at half past seven.', [
    '七点半 我 吃 早饭',
  ]),
  reorder('routine-5', 'routine', '我 常常 去 图书馆 看书。', 'I often go to the library to read.'),
  reorder('routine-6', 'routine', '起床以后 我 先 洗澡。', 'After getting up I shower first.', [
    '我 起床以后 先 洗澡',
  ]),
  reorder('routine-7', 'routine', '电影 几点 开始？', 'What time does the film start?'),
  reorder('routine-8', 'routine', '银行 上午九点 开门。', 'The bank opens at 9 a.m.'),
  reorder('routine-9', 'routine', '我 有时候 看 电视。', 'Sometimes I watch TV.'),
  reorder('routine-10', 'routine', '我 每天 都 喝 咖啡。', 'I drink coffee every single day.'),
  reorder('routine-11', 'routine', '我 跟 中国朋友 见面。', 'I meet a Chinese friend.'),
  reorder('routine-12', 'routine', '你 今天 有 什么 安排？', 'What are your plans for today?', [
    '今天 你 有 什么 安排',
  ]),
  reorder('routine-13', 'routine', '我 每个月 都 去 上海。', 'I go to Shanghai every month.', [
    '每个月 我 都 去 上海',
  ]),
  reorder('routine-14', 'routine', '我 先 洗手 然后 吃饭。', 'I wash my hands first, then eat.'),
  reorder('dates-13', 'dates', '我们 2027年 1月 12号 考试。', 'Our exam is on 12 January 2027.'),
  reorder('dates-14', 'dates', '今天 我 请 你。', "I'll treat you today.", ['我 今天 请 你']),
  reorder('dates-15', 'dates', '明天 不是 12月1号。', 'Tomorrow is not 1 December.'),
  reorder(
    'dates-16',
    'dates',
    '你 第一次 来 中国 是 几几年？',
    'What year did you first come to China?',
  ),
  reorder(
    'routine-15',
    'routine',
    '我 先 去食堂吃早饭， 然后 去教室上课。',
    'First I go to the canteen for breakfast, then to class.',
  ),
  reorder('routine-16', 'routine', '我 每年 都 去 滑雪。', 'I go skiing every year.'),
  reorder('routine-17', 'routine', '电影 下午两点半 开始。', 'The film starts at 2:30 p.m.'),
  reorder(
    'routine-18',
    'routine',
    '我 有时候 去图书馆， 有时候 去运动。',
    'Sometimes I go to the library, sometimes I do sport.',
  ),
  reorder(
    'routine-19',
    'routine',
    '我 下周 去 上海 旅游。',
    "Next week I'm travelling to Shanghai.",
    ['下周 我 去 上海 旅游'],
  ),
  reorder(
    'routine-20',
    'routine',
    '图书馆 每天 几点 开门？',
    'What time does the library open every day?',
  ),
];

const DIALOGUE: readonly DialogueItem[] = [
  dialogue('intro-1', 'intro', ['A 你__？', 'B 我学习汉语。'], '什么', ['学习什么', '学什么']),
  dialogue('intro-2', 'intro', ['A 老师，您__？', 'B 我姓张。'], '贵姓', ['贵姓']),
  dialogue('intro-3', 'intro', ['A 你叫__？', 'B 我叫林娜。'], '名字', ['什么名字']),
  dialogue('intro-4', 'intro', ['A 你是__？', 'B 我是法国人。'], '哪', ['哪国人']),
  dialogue('intro-5', 'intro', ['A 我是西班牙人。他呢？', 'B 他__。'], '也', ['也是西班牙人']),
  dialogue('intro-6', 'intro', ['A 他__？', 'B 他是马丁，是我的同学。'], '谁', ['是谁']),
  dialogue('intro-7', 'intro', ['A 你们__？', 'B 我们不学法语。'], '吗', [
    '学法语吗',
    '学习法语吗',
  ]),
  dialogue('intro-8', 'intro', ['A 你是老师吗？', 'B 我__，我是学生。'], '不', [
    '不是老师',
    '不是',
  ]),
  dialogue('intro-9', 'intro', ['A 你是哪国人？', 'B __。'], '西班牙', [
    '我是西班牙人',
    '西班牙人',
  ]),
  dialogue('intro-10', 'intro', ['A 认识你很高兴。', 'B __。'], '也', [
    '认识你我也很高兴',
    '我也很高兴',
  ]),
  dialogue('intro-11', 'intro', ['A 你__？', 'B 会，我会说汉语。'], '会', ['会说汉语吗']),
  dialogue('family-1', 'family', ['A 你家__？', 'B 我家有四口人。'], '几', ['有几口人']),
  dialogue('family-2', 'family', ['A 你爸爸__？', 'B 他是律师。'], '做', ['做什么工作']),
  dialogue('family-3', 'family', ['A 你们班__？', 'B 我们班有26个学生。'], '多少', [
    '有多少个学生',
    '有多少学生',
  ]),
  dialogue(
    'family-4',
    'family',
    ['A 你有姐姐吗？', 'B 有。', 'A 你有__？', 'B 我有两个姐姐。'],
    '几',
    ['几个姐姐'],
  ),
  dialogue('family-5', 'family', ['A 你们班有美国人吗？', 'B __。'], '没有', [
    '没有',
    '没有美国人',
    '我们班没有美国人',
  ]),
  dialogue('family-6', 'family', ['A 你爸爸妈妈是医生吗？', 'B 对，他们__。'], '都', ['都是医生']),
  dialogue('family-7', 'family', ['A 你妹妹__？', 'B 她十岁。'], '几', ['几岁', '今年几岁']),
  dialogue('family-8', 'family', ['A 你有弟弟吗？', 'B __。'], '没有', ['没有', '我没有弟弟']),
  dialogue('shopping-1', 'shopping', ['A 你要__？', 'B 我要一个面包。'], '什么', ['什么']),
  dialogue('shopping-2', 'shopping', ['A 面包__？', 'B 4.5块一个。'], '多少钱', ['多少钱一个']),
  dialogue('shopping-3', 'shopping', ['A 你要__？', 'B 我要两个。'], '几', ['几个']),
  dialogue('shopping-4', 'shopping', ['A 两个面包，一杯可乐，__？', 'B 一共11块。'], '一共', [
    '一共多少钱',
  ]),
  dialogue('shopping-5', 'shopping', ['A 谢谢！', 'B __。'], '客气', ['不客气']),
  dialogue('shopping-6', 'shopping', ['A 你想买什么？', 'B 我__。'], '想', [
    '想买一台电脑',
    '想买电脑',
  ]),
  dialogue('shopping-7', 'shopping', ['A 你要一杯咖啡，还要什么？', 'B 我__。'], '再', [
    '再要一瓶可乐',
  ]),
  dialogue('shopping-8', 'shopping', ['A 香蕉__？', 'B 三块五一斤。'], '多少钱', ['多少钱一斤']),
  dialogue('shopping-9', 'shopping', ['A 你要喝什么？', 'B 我要__。'], '杯', [
    '一杯咖啡',
    '一杯可乐',
  ]),
  dialogue('shopping-10', 'shopping', ['A 你要__？', 'B 我要这种。'], '哪种', ['哪种']),
  dialogue('places-1', 'places', ['A 你__？', 'B 我去银行。你呢？'], '哪儿', ['去哪儿']),
  dialogue('places-2', 'places', ['A 我去银行。你呢？', 'B 我去__。'], '买东西', [
    '超市买东西',
    '商店买东西',
  ]),
  dialogue('places-3', 'places', ['A 请问，__？', 'B 前边有一个超市。'], '这儿有……吗', [
    '这儿有超市吗',
  ]),
  dialogue('places-4', 'places', ['A 请问，图书馆__？', 'B 在教学楼旁边。'], '哪儿', ['在哪儿']),
  dialogue('places-5', 'places', ['A 我去图书馆。', 'B 我也去图书馆，你__吧。'], '跟……一起', [
    '跟我一起去',
  ]),
  dialogue('places-6', 'places', ['A 这儿__？', 'B 这儿是教学楼。我们在这儿上课。'], '什么地方', [
    '是什么地方',
  ]),
  dialogue('places-7', 'places', ['A 你要买什么？', 'B 我要买一个面包，__。'], '还', [
    '还要一瓶水',
  ]),
  dialogue('places-8', 'places', ['A 你的桌子上边有什么？', 'B 我的桌子上边__。'], '台', [
    '有一台电脑',
  ]),
  dialogue('places-9', 'places', ['A 北京在哪儿？', 'B 北京__。'], '北边', [
    '在中国北边',
    '在中国的北边',
  ]),
  dialogue('campus-1', 'campus', ['A 你每天去哪儿？', 'B 我每天__。'], '游泳馆', [
    '去游泳馆游泳',
    '去游泳馆',
  ]),
  dialogue('campus-2', 'campus', ['A 游泳馆在哪个门旁边？', 'B 游泳馆__。'], '旁边', [
    '在西门旁边',
  ]),
  dialogue('campus-3', 'campus', ['A 北门旁边有什么？', 'B 北门旁边__。'], '篮球场', [
    '有篮球场',
    '有十二个篮球场',
  ]),
  dialogue('campus-4', 'campus', ['A 你经常去图书馆吗？', 'B 对，我__。'], '经常', [
    '经常去图书馆',
    '经常去图书馆学习',
  ]),
  dialogue('campus-5', 'campus', ['A 超市在哪儿？', 'B 超市__。'], '负一楼', ['在负一楼']),
  dialogue('dates-1', 'dates', ['A 今天__？', 'B 今天17号。'], '几', ['几号']),
  dialogue('dates-2', 'dates', ['A 今天__？', 'B 今天星期二。'], '星期', ['星期几']),
  dialogue('dates-3', 'dates', ['A 你的生日__？', 'B 我的生日12月20号。'], '几月', [
    '几月几号',
    '是几月几号',
  ]),
  dialogue('dates-4', 'dates', ['A 这个星期天你做什么？', 'B 我__。'], '准备', [
    '准备去超市买东西',
  ]),
  dialogue('dates-5', 'dates', ['A 这是__？', 'B 这是林娜的手机。'], '谁的', ['谁的手机']),
  dialogue('dates-6', 'dates', ['A 我去超市，你__，怎么样？', 'B 太好了！我也想去买东西。'], '跟', [
    '跟我一起去',
  ]),
  dialogue('dates-7', 'dates', ['A 你有__中文书？', 'B 我有三本中文书。'], '几', ['几本']),
  dialogue('dates-8', 'dates', ['A 今天是我的生日。', 'B __！'], '祝', ['祝你生日快乐']),
  dialogue('dates-9', 'dates', ['A 今天晚上你__？', 'B 有时间，什么事？'], '时间', ['有时间吗']),
  dialogue('dates-10', 'dates', ['A 你__回国？', 'B 我准备一月回国。'], '什么时候', ['什么时候']),
  dialogue('dates-11', 'dates', ['A 今天23号，昨天几号？', 'B __。'], '昨天', [
    '昨天22号',
    '昨天二十二号',
  ]),
  dialogue('dates-12', 'dates', ['A 来中国以前，你在哪儿？', 'B __。'], '以前', [
    '来中国以前我在西班牙',
    '以前我在西班牙',
  ]),
  dialogue('routine-1', 'routine', ['A 你每天几点起床？', 'B 我__。'], '点', [
    '七点起床',
    '早上七点起床',
    '每天七点起床',
  ]),
  dialogue('routine-2', 'routine', ['A 你几点吃午饭？', 'B 我__。'], '中午', ['中午十二点吃午饭']),
  dialogue('routine-3', 'routine', ['A 你星期天做什么？', 'B 我__。'], '去', ['去动物园']),
  dialogue('routine-4', 'routine', ['A 现在几点？（3:30）', 'B 现在__。'], '半', [
    '三点半',
    '3点半',
  ]),
  dialogue('routine-5', 'routine', ['A 你每天吃早饭吗？', 'B 我__。'], '有时候', [
    '有时候吃早饭有时候不吃早饭',
    '有时候吃早饭',
  ]),
  dialogue('routine-6', 'routine', ['A 你今天晚上有什么安排？', 'B 我__。'], '看电影', [
    '想去看电影',
    '要去看电影',
    '去看电影',
  ]),
  dialogue('routine-7', 'routine', ['A 起床以后你做什么？', 'B 我__。'], '先……然后', [
    '先洗澡然后吃早饭',
  ]),
  dialogue('routine-8', 'routine', ['A 电影几点开始？', 'B __。'], '开始', [
    '下午两点半开始',
    '两点半开始',
  ]),
  dialogue('routine-9', 'routine', ['A 图书馆每天几点开门？', 'B __。'], '开门', [
    '早上八点开门',
    '八点开门',
  ]),
  dialogue('routine-10', 'routine', ['A 你常常去图书馆吗？', 'B 不常去，我__。'], '有时候', [
    '有时候去',
    '有时候去图书馆',
  ]),
  dialogue('routine-11', 'routine', ['A 喂，今天下午你有时间吗？', 'B 有时间，__？'], '事', [
    '什么事',
    '有什么事',
  ]),
  dialogue('routine-12', 'routine', ['A 你周末常常做什么？', 'B 我__。'], '每', [
    '每个周末都去爬山',
    '每周都去看电影',
  ]),
  dialogue('dates-13', 'dates', ['A 你__？', 'B 我2002年出生。'], '出生', [
    '几几年出生',
    '哪一年出生',
    '哪年出生',
  ]),
  dialogue('dates-14', 'dates', ['A 你__来中国？', 'B 我九月来中国。'], '几月', ['几月']),
  dialogue('dates-15', 'dates', ['A 我们周末去爬山，怎么样？', 'B __。'], '没问题', [
    '没问题',
    '好没问题',
    'OK没问题',
  ]),
  dialogue('dates-16', 'dates', ['A 周五我们一起踢足球，怎么样？', 'B __，我没有时间。'], '行', [
    '不行',
  ]),
  dialogue('routine-13', 'routine', ['A 你今天有什么安排？', 'B 上午九点我__。'], '见面', [
    '跟中国朋友见面',
    '跟朋友见面',
    '和朋友见面',
  ]),
  dialogue('routine-14', 'routine', ['A 你周末常常做什么？', 'B 我__。'], '有时候……有时候', [
    '有时候去市中心有时候在宿舍',
  ]),
  dialogue('routine-15', 'routine', ['A 今天下午你做什么？', 'B 我先去图书馆学习，__。'], '然后', [
    '然后去运动',
  ]),
  dialogue(
    'routine-16',
    'routine',
    ['A 电影几点开始？', 'B 下午两点半开始。我们__去吧。'],
    '一刻',
    ['两点一刻'],
  ),
  dialogue('routine-17', 'routine', ['A 你每天都吃早饭吗？', 'B 不，我__。'], '不是每天', [
    '不是每天吃早饭',
    '不是每天都吃早饭',
  ]),
];

export const EXERCISE_BANK: ExerciseBank = {
  lessons: LESSONS,
  vocab: VOCAB,
  fill: FILL,
  reorder: REORDER,
  dialogue: DIALOGUE,
};
