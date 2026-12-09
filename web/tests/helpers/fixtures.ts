/** Expected values copied from the Android ScanAccuracyTest.kt / RealPhotoScannerTest.kt. */
export const LABELED: Record<string, string> = {
  "warehouse_151107.jpg": "7290019629528",
  "warehouse_151109.jpg": "7290019629528",
  "warehouse_151118.jpg": "4714218000139",
  "warehouse_151125.jpg": "4714218000139",
  "warehouse_151155.jpg": "7296015072054",
  "warehouse_151158.jpg": "7296015072054",
  "web_israel_food_01.jpg": "7290112357113",
  "web_israel_food_02.jpg": "7290112357113",
  "web_israel_food_03.jpg": "7290119042128",
  "web_israel_food_04.jpg": "7290011126469",
  "web_israel_food_06.jpg": "7290018752609",
  "web_israel_food_07.jpg": "7290011498795",
  "web_israel_food_08.jpg": "7290001491096",
  "web_israel_food_09.jpg": "7290001491096",
  "web_israel_food_10.jpg": "7290001491096",
  "web_israel_food_11.jpg": "7290001491096",
  "web_israel_food_12.jpg": "7290112490759",
  "web_israel_food_13.jpg": "7290112490759",
  "web_israel_food_14.jpg": "6940152200405",
  "web_israel_food_15.jpg": "7290015161190",
  "web_israel_food_16.jpg": "7296073293583",
  "web_israel_food_17.jpg": "7296073293583",
  "web_israel_food_18.jpg": "7296073293583",
  "web_israel_food_19.jpg": "7290003485222",
  "web_israel_food_20.jpg": "7290003060047",
  "web_israel_food_21.jpg": "7290003060047",
  "web_israel_food_22.jpg": "7290005437632",
  "web_israel_food_24.jpg": "7290112357113",
  "web_qr-code-wikimedia_commons_photo_challenges_are_fun.jpg": "Wikimedia Commons photo challenges are fun!",
};

/** Small codes with enough pixels per bar to decode. */
export const SMALL_READABLE: Record<string, string> = {
  "small_ean13_240px.jpg": "5901234123457",
  "small_ean13_160px.jpg": "5901234123457",
  "small_upca_240px.jpg": "036000291452",
  "small_upca_160px.jpg": "036000291452",
  "small_ean8_160px.jpg": "65833254",
  "small_ean8_110px.jpg": "65833254",
  "small_code39_176px.jpg": "1234567890",
  "small_qr_100px.jpg": "http://en.m.wikipedia.org",
  "small_qr_64px.jpg": "http://en.m.wikipedia.org",
  "small_datamatrix_88px.jpg": "Wikipedia, the free encyclopedia",
  "small_datamatrix_66px.jpg": "Wikipedia, the free encyclopedia",
  "small_isbn_234px.jpg": "9783161484100",
  "small_photo_ean_obst_250px.jpg": "2404105001722",
};

/** About 1 px per module or less: may be missed, must never be misread. */
export const SMALL_TINY: Record<string, string> = {
  "small_ean13_120px.jpg": "5901234123457",
  "small_upca_120px.jpg": "036000291452",
  "small_ean8_80px.jpg": "65833254",
  "small_code39_130px.jpg": "1234567890",
  "small_qr_48px.jpg": "http://en.m.wikipedia.org",
  "small_datamatrix_44px.jpg": "Wikipedia, the free encyclopedia",
};

/** zxing omits the leading FNC1 (ASCII 29) that ML Kit prepends. */
export const MILK_DM = "0104607078117294215fGHNL93H/xN";

export const path = (name: string) => (name.startsWith("small_") ? `accuracy/small/${name}` : `accuracy/${name}`);
