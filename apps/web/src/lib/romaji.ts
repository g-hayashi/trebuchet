/** ひらがな 1 文字の訓令式のローマ字（拗音・促音・ん は `toRomaji` で組み立てる） */
const KANA: Readonly<Record<string, string>> = {
  あ: "a",
  い: "i",
  う: "u",
  え: "e",
  お: "o",
  か: "ka",
  き: "ki",
  く: "ku",
  け: "ke",
  こ: "ko",
  が: "ga",
  ぎ: "gi",
  ぐ: "gu",
  げ: "ge",
  ご: "go",
  さ: "sa",
  し: "si",
  す: "su",
  せ: "se",
  そ: "so",
  ざ: "za",
  じ: "zi",
  ず: "zu",
  ぜ: "ze",
  ぞ: "zo",
  た: "ta",
  ち: "ti",
  つ: "tu",
  て: "te",
  と: "to",
  だ: "da",
  ぢ: "zi",
  づ: "zu",
  で: "de",
  ど: "do",
  な: "na",
  に: "ni",
  ぬ: "nu",
  ね: "ne",
  の: "no",
  は: "ha",
  ひ: "hi",
  ふ: "hu",
  へ: "he",
  ほ: "ho",
  ば: "ba",
  び: "bi",
  ぶ: "bu",
  べ: "be",
  ぼ: "bo",
  ぱ: "pa",
  ぴ: "pi",
  ぷ: "pu",
  ぺ: "pe",
  ぽ: "po",
  ま: "ma",
  み: "mi",
  む: "mu",
  め: "me",
  も: "mo",
  や: "ya",
  ゆ: "yu",
  よ: "yo",
  ら: "ra",
  り: "ri",
  る: "ru",
  れ: "re",
  ろ: "ro",
  わ: "wa",
  を: "o",
  ん: "n",
  ぁ: "a",
  ぃ: "i",
  ぅ: "u",
  ぇ: "e",
  ぉ: "o",
};
const SMALL_Y: Readonly<Record<string, string>> = { ゃ: "ya", ゅ: "yu", ょ: "yo" };

/** ひらがなを訓令式のローマ字にする（き＋ゃ → kya、っ は次の子音を重ねる）。表にない文字は落とす */
export function toRomaji(kana: string): string {
  let out = "";
  let geminate = false;
  const chars = [...kana];
  for (let i = 0; i < chars.length; i += 1) {
    const c = chars[i] ?? "";
    if (c === "っ") {
      geminate = true;
      continue;
    }
    let syllable = KANA[c] ?? "";
    const y = SMALL_Y[chars[i + 1] ?? ""];
    if (y !== undefined && syllable.endsWith("i")) {
      syllable = syllable.slice(0, -1) + y;
      i += 1;
    }
    if (geminate && syllable !== "") out += syllable[0];
    geminate = false;
    out += syllable;
  }
  return out;
}

/**
 * 検索のためにローマ字の綴りを 1 つの形にそろえる（ヘボン式・訓令式・入力の癖を同じにする）。
 * 入力にも読みにも同じものを掛けて比べる。情報は落ちる（にゅ と んゆ は同じ）が、絞り込みには足りる
 */
export function canonicalRomaji(romaji: string): string {
  return (
    romaji
      .toLowerCase()
      .replace(/['\s-]/g, "")
      // 末尾の打ちかけは子音だけにする（sh → s なら し(si)・しゃ(sya) のどちらにも一致する）
      .replace(/sh$/, "s")
      .replace(/(ch|ts|c)$/, "t")
      .replace(/f$/, "h")
      .replace(/j$/, "z")
      .replace(/tch/g, "tt")
      .replace(/shi/g, "si")
      .replace(/chi/g, "ti")
      .replace(/tsu/g, "tu")
      .replace(/fu/g, "hu")
      .replace(/ji/g, "zi")
      .replace(/sh/g, "sy")
      .replace(/ch/g, "ty")
      .replace(/j/g, "zy")
      .replace(/m(?=[bp])/g, "n")
      .replace(/nn/g, "n")
  );
}
