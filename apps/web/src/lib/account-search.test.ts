import { describe, expect, it } from "vitest";
import { filterAccounts, matchesAccount } from "./account-search";

const accounts = [
  { code: "1010", name: "現金", isSystem: true },
  { code: "1020", name: "普通預金", isSystem: true },
  { code: "5120", name: "通信費", isSystem: true },
  { code: "5320", name: "つうしん強化費", isSystem: false },
  { code: "1090", name: "ＡＢＣ口座", isSystem: false },
];

const codes = (query: string) => filterAccounts(accounts, query).map((a) => a.code);

describe("account-search（011 R5、D3）", () => {
  it("空の検索はすべて返す（順序を変えない）", () => {
    expect(codes("")).toEqual(["1010", "1020", "5120", "5320", "1090"]);
    expect(codes("  ")).toEqual(["1010", "1020", "5120", "5320", "1090"]);
  });

  it("名前の部分一致", () => {
    expect(codes("預金")).toEqual(["1020"]);
  });

  it("コードの部分一致", () => {
    expect(codes("512")).toEqual(["5120"]);
    expect(codes("10")).toEqual(["1010", "1020", "1090"]);
  });

  it("NFKC: 全角の入力・大文字小文字を区別しない", () => {
    expect(codes("５１２")).toEqual(["5120"]);
    expect(codes("abc")).toEqual(["1090"]);
    expect(codes("ａｂｃ")).toEqual(["1090"]);
  });

  it("最初からある科目はひらがなの読みで探せる", () => {
    expect(codes("げんきん")).toEqual(["1010"]);
    expect(codes("つうしん")).toEqual(["5120", "5320"]);
  });

  it("利用者の科目は名前とコードだけ（読みの表は使わない）", () => {
    // 5320 は読みの表にないが、名前に「つうしん」を含むので名前で一致する
    expect(codes("つうしん")).toContain("5320");
    // 利用者の科目のコードが偶然 seed のコードと同じでも、読みでは一致しない
    expect(matchesAccount({ code: "1010", name: "別の科目", isSystem: false }, "げんきん")).toBe(
      false,
    );
    expect(matchesAccount({ code: "1010", name: "別の科目", isSystem: true }, "げんきん")).toBe(
      true,
    );
  });

  describe("最初からある科目は、読みのローマ字（英字のまま）でも探せる", () => {
    const system = (code: string, name: string) => ({ code, name, isSystem: true });
    const hits = (account: ReturnType<typeof system>, ...queries: string[]) =>
      queries.map((q) => matchesAccount(account, q));

    it("ローマ字の部分一致。打ちかけ・大文字・全角でもよい", () => {
      expect(hits(system("5260", "会議費"), "kaigi", "kaig", "KAIGI", "ｋａｉｇｉ")).toEqual([
        true,
        true,
        true,
        true,
      ]);
      expect(codes("genkin")).toEqual(["1010"]);
      expect(codes("yokin")).toEqual(["1020"]);
    });

    it("ヘボン式と訓令式のどちらの綴りでもよい（shi/si・chi/ti・tsu/tu・fu/hu・ji/zi・sha/sya）", () => {
      expect(hits(system("5120", "通信費"), "tsuushin", "tuusin")).toEqual([true, true]);
      expect(hits(system("5230", "地代家賃"), "chidai", "tidai", "yachin")).toEqual([
        true,
        true,
        true,
      ]);
      expect(hits(system("5190", "福利厚生費"), "fukuri", "hukuri")).toEqual([true, true]);
      expect(hits(system("3010", "事業主借"), "jigyou", "zigyou", "jigyonushi")).toEqual([
        true,
        true,
        false, // 「ぎょう」の「う」は省けない
      ]);
      expect(hits(system("5160", "修繕費"), "shuuzen", "syuuzen")).toEqual([true, true]);
    });

    it("sh・ch・ts・j の打ちかけでも、し／しゃ・ち／ちゃ・つ・じ／じゃ のどちらにも一致する", () => {
      expect(hits(system("5250", "支払手数料"), "sh", "shi", "shih")).toEqual([true, true, true]);
      expect(hits(system("5160", "修繕費"), "sh", "shu")).toEqual([true, true]);
      expect(hits(system("5230", "地代家賃"), "ch", "yach")).toEqual([true, true]);
      expect(hits(system("5120", "通信費"), "ts")).toEqual([true]);
      expect(hits(system("3010", "事業主借"), "j")).toEqual([true]);
    });

    it("ヘボン式の打ちかけの f・c でも、1 文字目から候補が消えない", () => {
      expect(hits(system("5190", "福利厚生費"), "f", "fu", "fukuri")).toEqual([true, true, true]);
      expect(hits(system("5230", "地代家賃"), "c", "ch", "chidai")).toEqual([true, true, true]);
    });

    it("記号（- '）だけの入力は、ローマ字として読みと比べない", () => {
      expect(codes("-")).toEqual([]);
      expect(codes("'")).toEqual([]);
      expect(codes(" - ")).toEqual([]);
    });

    it("促音（っ）と、ん の nn・m の綴り", () => {
      expect(hits(system("5310", "雑費"), "zappi")).toEqual([true]);
      expect(hits(system("5270", "新聞図書費"), "shinbun", "shinnbunn", "shimbun")).toEqual([
        true,
        true,
        true,
      ]);
    });

    it("利用者の科目と、日本語・数字の検索には使わない", () => {
      expect(matchesAccount({ code: "5260", name: "会議費", isSystem: false }, "kaigi")).toBe(
        false,
      );
      expect(codes("xyz")).toEqual([]);
      expect(codes("10")).toEqual(["1010", "1020", "1090"]);
    });
  });

  it("一致しなければ空", () => {
    expect(codes("存在しない")).toEqual([]);
  });
});
