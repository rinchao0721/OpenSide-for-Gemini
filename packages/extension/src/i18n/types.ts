// 英文字典须与中文字典结构完全一致，叶子放宽为 string
export type WidenDict<T> = {
  [K in keyof T]: T[K] extends string ? string : WidenDict<T[K]>;
};

type DictLeaves<T, P extends string = ''> = {
  [K in keyof T & string]: T[K] extends string ? `${P}${K}` : DictLeaves<T[K], `${P}${K}.`>;
}[keyof T & string];

export type Locale = 'zh' | 'en';

export type TranslateParams = Record<string, string | number>;

export type { DictLeaves };
