import type { HistoryRecord } from "../../utils/history";

/**
 * 翻译错误：message 为「面向用户的完整提示」（如 [配置错误] ...），
 * runner 会原样作为 result 展示，不再二次包装。
 */
export class TranslateError extends Error {}

/** 引擎只能读取翻译输入，不接触任务状态、历史记录或界面。 */
export interface TranslationRequest {
  readonly raw: string;
  readonly langfrom: string;
  readonly langto: string;
  readonly signal?: AbortSignal;
  /** 流式译文的累计快照，最终结果仍由 translate 返回。 */
  readonly onProgress?: (text: string) => void;
}

export interface TranslationResult {
  readonly text: string;
}

export type TranslationContext = readonly Readonly<HistoryRecord>[];

/**
 * 翻译服务统一接口（对应 DocBoxTrans 的 ITranslateEngine）。
 * 约定：translate 返回译文；失败时抛错，由任务管线统一提交结果和更新状态。
 */
export interface TranslateService {
  /** 稳定服务 ID：llm / llm-* / google / bing / tencent / youdao / cnki。 */
  id: string;
  readonly configRevision?: string;
  /** 服务类型，本插件当前只有整句翻译。 */
  type: "sentence";
  /**
   * 在给定配置下该服务是否具备上下文能力（把此前的成功翻译作为参考）。
   * 这只是必要条件，是否真正携带上下文还取决于用户是否勾选了「上下文增强翻译」。
   */
  supportsContext: () => boolean;
  /**
   * 翻译给定文本。context 为「旧 → 新」的成功翻译配对（仅用于统一术语与表达，不作为待翻译内容）；
   * 不支持上下文的服务应忽略它。
   */
  translate: (
    data: TranslationRequest,
    context: TranslationContext,
  ) => Promise<TranslationResult>;
}
