use super::{effect, get, Board, Effect, Stat::*};

mod attack;
mod damage;

pub(super) fn effects(id: &str, num: usize, bb: &Board, module: &str, level: usize) -> Vec<Effect> {
    let mut out = attack::effects(id, num, bb, module, level);
    out.extend(damage::effects(id, num, bb, module, level));
    // 発生元の素質からも全体バフを操作できる。同じ値を本人用の効果として重ねない。
    for buff in super::super::buffers::raw_conditional_sourced() {
        let Some(source) = &buff.source else { continue };
        if source.operator.strip_prefix("char_") == Some(id)
            && source.talent == Some(num - 1)
            && source.key.as_ref().is_some_and(|key| get(bb, key) > 0.)
        {
            out.push(global(&buff.id));
        }
    }
    // 未解放の追加効果、装備時だけ現れるキー、早い昇進段階の空値は表示しない。
    out.retain(|e| e.value.is_finite() && e.value != 0.);
    out
}

fn global(key: &'static str) -> Effect {
    effect(Global, 1., "").key(key)
}
