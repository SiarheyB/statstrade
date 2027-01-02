// Человекочитаемые подписи для машинных ключей levelType/signals, которые
// хранятся в LevelSetup как есть (levels.ts/breakoutSignals.ts) — БД и API
// остаются на английских ключах (стабильные, не завязаны на локаль), а сюда
// вынесен перевод только для отображения в UI.

export const LEVEL_TYPE_LABELS: Record<string, string> = {
  break_point: "точка излома тренда",
  parabar: "от параБАРа",
  structure_break: "подтверждённый слом структуры",
  retracement: "откат",
  mirror: "зеркальный",
  historical: "исторический",
  gap: "GAP",
  range_border: "граница диапазона",
  local_stop: "локальная опорная точка",
};

export function levelTypeLabel(type: string, en = false): string {
  if (en) return LEVEL_TYPES_EN[type] ?? type;
  return LEVEL_TYPE_LABELS[type] ?? type;
}

export const DIRECTION_LABELS: Record<string, string> = {
  long: "лонг",
  short: "шорт",
};

export function directionLabel(direction: string | null | undefined, en = false): string {
  if (!direction) return "";
  if (en) return direction;
  return DIRECTION_LABELS[direction] ?? direction;
}

// Почему уровень не попал в выдачу — для статистики пересчёта в админке.
export const BIAS_2B_SIGNAL_LABELS: Record<string, string> = {
  false_breakout_2b: "уровень пробит, но закрылись впритык за ним",
  fast_approach_2b: "быстрый подход большими барами",
  far_retest_2b: "дальний ретест — уровень давно не трогали",
};

export const REJECT_REASON_LABELS: Record<string, string> = {
  consecutive_false_breakouts: "несколько ложных пробоев подряд",
  level_already_taken: "уровень уже пробит",
  turned_away_from_level: "цена развернулась от уровня",
  blocked_path: "на пути есть другие уровни",
  no_2b_preconditions: "нет предпосылок ЛП2Б",
  close_far_from_level: "день закрылся далеко от уровня",
  did_not_reach_level: "вчера до уровня не дошли",
  close_near_level: "вчера подошли слишком близко для ЛП (нет разгона на прокол)",
  level_chopped: "уровень распилен",
  too_many_false_breakouts: "слишком много ложных пробоев",
  deep_false_breakout: "был глубокий ложный пробой",
  contaminated_zone: "за уровнем проторгованная зона",
  no_runway: "нет запаса хода до следующего уровня",
  no_breakout_preconditions: "нет предпосылок к пробою (подход не спокойный)",
  no_false_breakout_preconditions: "нет предпосылок к ЛП (подход не быстрый)",
  counter_trend: "Сетап против глобального тренда",
  unconfirmed_deep_pierce: "Глубокий прокол вчера, уровень ещё не выстоял",
  not_retracement_source: "уровень не от отката структуры",
  retest_too_recent: "недавнее касание уровня",
};

export function rejectReasonLabel(key: string, en = false): string {
  if (en) return REJECTIONS_EN[key] ?? key;
  return REJECT_REASON_LABELS[key] ?? key;
}

export const SIGNAL_LABELS: Record<string, string> = {
  small_bars_approach: "подход на малых барах",
  big_bars_approach: "подход на больших барах",
  accumulation_before_level: "накопление перед уровнем",
  long_move_no_accumulation: "длинное безоткатное движение без накопления",
  close_near_level: "закрытие дня близко к уровню",
  close_far_from_level: "закрытие дня далеко от уровня",
  open_far_from_level: "открытие дня далеко от уровня",
  near_retest: "недавний ретест уровня",
  far_retest: "дальний ретест (>30 дней)",
  no_reaction_to_false_breakout: "нет реакции на прошлый ложный пробой",
  volume_supports_impulse: "объём подтверждает импульс",
  volume_spike_on_pierce: "всплеск объёма на проколе уровня",
  paranormal_no_pullback: "паранормальный бар без отката",
  level_confirmed: "уровень подтверждён после БСУ",
};

export function signalLabel(key: string, en = false): string {
  if (en) return SIGNALS_EN[key] ?? key;
  return SIGNAL_LABELS[key] ?? BIAS_2B_SIGNAL_LABELS[key] ?? key;
}

const LEVEL_TYPES_EN: Record<string, string> = {
  break_point: "trend turning point",
  parabar: "wide-range bar",
  structure_break: "confirmed break of structure",
  retracement: "pullback",
  mirror: "role reversal",
  historical: "historical level",
  gap: "gap",
  range_border: "range boundary",
  local_stop: "local pivot",
};

const REJECTIONS_EN: Record<string, string> = {
  consecutive_false_breakouts: "consecutive false breakouts",
  level_already_taken: "level already broken",
  turned_away_from_level: "price turned away from the level",
  blocked_path: "other levels block the path",
  no_2b_preconditions: "no two-bar false breakout conditions",
  close_far_from_level: "daily close too far from the level",
  did_not_reach_level: "price did not reach the level yesterday",
  close_near_level: "too close to the level for a false breakout",
  level_chopped: "repeated crossings",
  too_many_false_breakouts: "too many false breakouts",
  deep_false_breakout: "deep false breakout",
  contaminated_zone: "prior trading beyond the level",
  no_runway: "no room before the next level",
  no_breakout_preconditions: "approach too fast for a breakout",
  no_false_breakout_preconditions: "approach too slow for a false breakout",
  counter_trend: "setup against the broader trend",
  unconfirmed_deep_pierce: "deep penetration yesterday, level still unconfirmed",
  not_retracement_source: "level did not form on a structural pullback",
  retest_too_recent: "level touched too recently",
};

const SIGNALS_EN: Record<string, string> = {
  false_breakout_2b: "price closed just beyond the level",
  fast_approach_2b: "fast approach with large bars",
  far_retest_2b: "first retest in a long time",
  small_bars_approach: "approach with small bars",
  big_bars_approach: "approach with large bars",
  accumulation_before_level: "accumulation before the level",
  long_move_no_accumulation: "extended move without pullbacks or accumulation",
  close_near_level: "daily close near the level",
  close_far_from_level: "daily close far from the level",
  open_far_from_level: "daily open far from the level",
  near_retest: "recent retest",
  far_retest: "retest after more than 30 days",
  no_reaction_to_false_breakout: "no reaction to the previous false breakout",
  volume_supports_impulse: "volume confirms momentum",
  volume_spike_on_pierce: "volume spike as price pierced the level",
  paranormal_no_pullback: "wide-range bar without a pullback",
  level_confirmed: "level confirmed after the origin bar",
};
