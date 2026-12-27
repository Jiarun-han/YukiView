export type Language = "zh" | "en";
const saved = localStorage.getItem("yukiview.language");
export const language: Language =
  saved === "zh" || saved === "en"
    ? saved
    : import.meta.env.PROD && import.meta.env.VITE_DEFAULT_LANGUAGE === "zh"
      ? "zh"
      : navigator.language.startsWith("zh")
        ? "zh"
        : "en";
document.documentElement.lang = language === "zh" ? "zh-CN" : "en";
export const say = (zh: string, en: string) => (language === "zh" ? zh : en);
export function changeLanguage() {
  localStorage.setItem("yukiview.language", language === "zh" ? "en" : "zh");
  location.reload();
}

const states: Record<string, string> = {
  BUY: "买入",
  SELL: "卖出",
  live: "实盘",
  paper: "模拟",
  closed: "已关闭",
  open: "待处理",
  resolved: "已解决",
  archived: "已归档",
  reviewed: "已复核",
  pending: "待处理",
  snoozed: "稍后提醒",
  ignored: "已忽略",
  done: "已完成",
  completed: "已完成",
  overdue: "已逾期",
  scheduled: "已安排",
  dismissed: "已忽略",
  verified: "已核实",
  unverified: "未核实",
  mismatch: "数量不符",
  blocked: "待核对",
  unavailable: "不可用",
  unknown: "未知",
  decrease: "减仓",
  increase: "加仓",
  entry: "建仓",
  exit: "清仓",
  add: "加仓",
  reduce: "减仓",
  close: "清仓",
  buy: "买入",
  sell: "卖出",
  fills: "成交明细",
  opening: "期初持仓",
  snapshot: "券商快照",
  snapshots: "券商快照",
  openings: "期初持仓",
  confirmed: "已确认",
  confirm: "确认",
  preview: "预览",
  expired: "已过期",
  previewed: "已预览",
  rejected: "已拒绝",
  ready: "就绪",
  ignored_duplicate: "重复记录",
  duplicate: "重复",
  imported: "已导入",
  accepted: "已接受",
  insert: "新增",
  added: "已添加",
  quarantined: "已隔离",
  excluded_eur: "排除欧元",
  skipped: "跳过",
  skip: "跳过",
  failed: "失败",
  succeeded: "成功",
  queued: "排队中",
  running: "执行中",
  resolved_issue: "已解决",
  thesis: "投资判断",
  recollection: "事后记录",
  habit: "交易习惯",
  price: "股价",
  earnings: "财报",
  notice: "公告",
  all: "全部",
  current: "当前",
  stale: "已更新",
  new: "新增",
  later: "事后回看",
  then: "当时视角",
  missing_opening: "缺少期初余额",
  missing_snapshot: "缺少快照",
  quantity_mismatch: "持仓数量不符",
  missing_cost: "缺少成本",
  position_mismatch: "持仓不符",
  partial: "部分完成",
};
export function displayCode(x?: string | null) {
  return !x ? "—" : language === "zh" ? (states[x] ?? x) : x;
}
