//! 敵のステータスの REST API（`GET /api/enemies/*`）。
//!
//! Claude が「この敵のステータス」「このスキルを見せるのにちょうど良い敵」を調べる用途。
//! 認証なしの公開で、全部 GET＋クエリ（claude.ai の web fetch は GET しか使えないため）。
//! データはビルド時に埋め込んだ Seed（`EnemySearch::embedded`）なので状態を持たない。
//!
//! risei の API と同じく、エラーは常に JSON で `did_you_mean` / `usage` を添え、未知の
//! クエリ引数は400にする。敵だけを引くもの（find・search・詳細）の数値は基本値で、ステージごとの
//! 補正は入らないことを応答の `note` に毎回書く（呼び出し側がステージの実際の値と取り違えないように）。
//! ステージを引くもの（stage・stages）は補正を入れた値を返し、入らないものを `note` に書く。

#[cfg(test)]
mod tests;

use crate::api::rest_common::{
    check_params, endpoint_usage, parse_limit, required, suggest, ApiError, ApiResult,
    EndpointSpec, ParamKind, ParamSpec, Params,
};
use crate::engine::enemy_search::stages::{StageFilter, StageSearch};
use crate::engine::enemy_search::{EnemyFilter, EnemySearch, Stat, IMMUNITY_KEYS};
use crate::engine::external_source::enemy_data::EnemyServer;
use crate::engine::external_source::stage_enemies::StageDifficulty;
use axum::extract::{OriginalUri, Path, Query};
use axum::http::StatusCode;
use axum::routing::get;
use axum::{Json, Router};
use serde_json::{json, Value};
use std::collections::HashMap;

pub const PREFIX: &str = "/api/enemies";

const NOTE: &str =
    "数値は敵の基本値。ステージによって使うレベル・上書き・強襲や契約の倍率が違うので、\
                    実際のステージでの値とは違うことがある。ステージでの値は enemy_stage / enemy_stages";

const STAGE_NOTE: &str =
    "stats はステージの上書きと、強襲などの倍率(modifiers。計算した順)を入れた値。other_effects(素質・スキルへの補正など)と、\
     ステージの仕掛け・戦闘中のバフ・契約や協約で選ぶ条件は入っていない。count は必ず出る数で、count_varies=true なら\
     抽選・条件・召喚で増える(count=0 なら条件つきでだけ出る)";

const FIND_DEFAULT_LIMIT: usize = 10;
/// 部分一致は id も見るので、`enemy_` のような短い語が全部の敵に当たる。認証なしの公開なので上限で応答の大きさを抑える。
const FIND_MAX_LIMIT: usize = 50;
const SEARCH_DEFAULT_LIMIT: usize = 50;
const SEARCH_MAX_LIMIT: usize = 500;
const STAGE_DEFAULT_LIMIT: usize = 3;
const STAGE_MAX_LIMIT: usize = 20;
const STAGES_DEFAULT_LIMIT: usize = 20;

const LEVEL_TYPES: [&str; 3] = ["NORMAL", "ELITE", "BOSS"];
const APPLY_WAYS: [&str; 4] = ["MELEE", "RANGED", "ALL", "NONE"];
const MOTIONS: [&str; 2] = ["WALK", "FLY"];

const SERVER_PARAM: ParamSpec = ParamSpec {
    name: "server",
    required: false,
    description: "global(日本版にいる敵だけ) / mainland(日本版に未実装で大陸版にだけいる敵。名前は中国語)。省略時は両方",
    kind: ParamKind::Choice(&["global", "mainland"]),
};

const DIFFICULTIES: [&str; 5] = ["normal", "challenge", "easy", "tough", "six_star"];

const DIFFICULTY_PARAM: ParamSpec = ParamSpec {
    name: "difficulty",
    required: false,
    description: "ステージの難度。normal(通常) / challenge(強襲) / easy(10章以降の低難度版) / tough(10章以降の高難度版) / six_star(六つ星)。省略時は全部",
    kind: ParamKind::Choice(&DIFFICULTIES),
};

const STAGE_SERVER_PARAM: ParamSpec = ParamSpec {
    name: "server",
    required: false,
    description: "global(日本版にあるステージだけ) / mainland(日本版に未実装で大陸版にだけあるステージ。名前は中国語)。省略時は両方",
    kind: ParamKind::Choice(&["global", "mainland"]),
};

const INDEX: EndpointSpec = EndpointSpec {
    path: "/api/enemies",
    description:
        "このAPIの使い方一覧(エンドポイント・引数・数値の名前・状態異常の名前・図鑑の評価の範囲)",
    params: &[],
    path_params: &[],
    mcp_tool: "enemy_info",

    example: r#"{}"#,
};

const FIND: EndpointSpec = EndpointSpec {
    path: "/api/enemies/find",
    description:
        "名前・id・図鑑番号(例: HS07)で敵を探し、全レベルの詳細を返す。完全一致があればそれだけ、\
                  無ければ部分一致。ひらがな/カタカナ・全角/半角・空白の違いは無視する",
    params: &[
        ParamSpec {
            name: "name",
            required: true,
            description: "敵の名前・id・図鑑番号(例: キッコウソウ, enemy_1306_mhtrtl, HS07)",
            kind: ParamKind::Text,
        },
        SERVER_PARAM,
        ParamSpec {
            name: "limit",
            required: false,
            description: "返す敵の数の上限(既定 10、最大 50)。total は上限で切る前の数",
            kind: ParamKind::Integer,
        },
    ],
    path_params: &[],
    mcp_tool: "enemy_find",

    example: r#"{"name":"キッコウソウ"}"#,
};

const DETAIL: EndpointSpec = EndpointSpec {
    path: "/api/enemies/{id}",
    description: "id(例: enemy_1306_mhtrtl)で敵1体の全レベルの詳細を返す",
    params: &[],
    path_params: &[ParamSpec {
        name: "id",
        required: true,
        description: "敵の id(例: enemy_1306_mhtrtl)。enemy_find / enemy_search の結果の id",
        kind: ParamKind::Text,
    }],
    mcp_tool: "enemy_detail",

    example: r#"{"id":"enemy_1306_mhtrtl"}"#,
};

/// 先頭に置く引数と、敵を絞る条件。`{key}_min` / `{key}_max` のキーは `Stat::key` と同じ
/// (テストが突き合わせる)。
macro_rules! search_params {
    ([$($extra:expr),* $(,)?], $server:expr, $limit:literal) => {
        search_params!(
            @stats [$($extra),*], $server, $limit,
            "hp" => "HP",
            "atk" => "攻撃力",
            "def" => "防御力",
            "res" => "術耐性",
            "ep_damage_res" => "損傷耐性",
            "ep_res" => "元素耐性",
            "move_speed" => "移動速度",
            "attack_interval" => "攻撃間隔(秒)",
            "weight" => "重量",
            "range" => "攻撃範囲の半径(マス)",
            "life_point_reduce" => "耐久値の減少量",
        )
    };
    (@stats [$($extra:expr),*], $server:expr, $limit:literal, $($key:literal => $label:literal),* $(,)?) => {
        &[
            $($extra,)*
            $(
                ParamSpec {
                    name: concat!($key, "_min"),
                    required: false,
                    description: concat!($label, "の下限(この値を含む)"),
                    kind: ParamKind::Number,
                },
                ParamSpec {
                    name: concat!($key, "_max"),
                    required: false,
                    description: concat!($label, "の上限(この値を含む)"),
                    kind: ParamKind::Number,
                },
            )*
            ParamSpec {
                name: "level_type",
                required: false,
                description: "NORMAL(通常) / ELITE(精鋭) / BOSS(ボス)",
                kind: ParamKind::Choice(&LEVEL_TYPES),
            },
            ParamSpec {
                name: "apply_way",
                required: false,
                description: "MELEE(近接攻撃) / RANGED(遠距離攻撃) / ALL / NONE(攻撃しない)",
                kind: ParamKind::Choice(&APPLY_WAYS),
            },
            ParamSpec {
                name: "motion",
                required: false,
                description: "WALK(地上) / FLY(飛行)",
                kind: ParamKind::Choice(&MOTIONS),
            },
            ParamSpec {
                name: "affected_by",
                required: false,
                description: "この状態異常が効く敵だけ(カンマ区切りで複数ならすべて効く)。名前は GET /api/enemies の immunities",
                kind: ParamKind::Text,
            },
            ParamSpec {
                name: "immune_to",
                required: false,
                description: "この状態異常が効かない敵だけ(カンマ区切りで複数ならすべて効かない)",
                kind: ParamKind::Text,
            },
            ParamSpec {
                name: "text",
                required: false,
                description: "名前・図鑑の「ステータス」欄・説明のどれかに含む語(例: 軽減, 分裂, 物理ダメージ)",
                kind: ParamKind::Text,
            },
            $server,
            ParamSpec {
                name: "include_hidden",
                required: false,
                description: "true で図鑑に載らない敵(召喚物・装置など)も含める(既定 false)",
                kind: ParamKind::Boolean,
            },
            ParamSpec {
                name: "sort",
                required: false,
                description: "並べ替える数値の名前(例: hp, def)。省略時は id 順",
                kind: ParamKind::Text,
            },
            ParamSpec {
                name: "order",
                required: false,
                description: "asc(既定。小さい順) / desc(大きい順)",
                kind: ParamKind::Choice(&["asc", "desc"]),
            },
            ParamSpec {
                name: "limit",
                required: false,
                description: concat!("返す件数の上限(既定 ", $limit, "、最大 500)。total は上限で切る前の件数"),
                kind: ParamKind::Integer,
            },
        ]
    };
}

const SEARCH: EndpointSpec = EndpointSpec {
    path: "/api/enemies/search",
    description: "数値の範囲・タイプ・状態異常・語で敵を逆引きする。判定は敵×レベルの1組ずつで、当たったレベルを1件として返す。1件ごとの応答が大きいので、最初は limit を10程度にして total を見てから広げる",
    params: search_params!([], SERVER_PARAM, 50),
    path_params: &[],
    mcp_tool: "enemy_search",

    example: r#"{"def_min":1000,"res_max":20,"limit":5}"#,
};

const STAGE: EndpointSpec = EndpointSpec {
    path: "/api/enemies/stage",
    description: "ステージの番号・名前・idから、出る敵と、そのステージでの値(ステージの上書きと強襲などの倍率を入れた後)・数を返す。難度違い(通常・強襲など)は別の1件になる",
    params: &[
        ParamSpec {
            name: "stage",
            required: true,
            description: "ステージの番号・名前・id(例: 5-10, 長夜の黎明, main_05-10)",
            kind: ParamKind::Text,
        },
        DIFFICULTY_PARAM,
        STAGE_SERVER_PARAM,
        ParamSpec {
            name: "detail",
            required: false,
            description: "true で素質の生の値(talents)と図鑑の評価(grades)も返す(既定 false。応答が大きくなる)",
            kind: ParamKind::Boolean,
        },
        ParamSpec {
            name: "limit",
            required: false,
            description: "返すステージの数の上限(既定 3、最大 20)。total は上限で切る前の数",
            kind: ParamKind::Integer,
        },
    ],
    path_params: &[],
    mcp_tool: "enemy_stage",

    example: r#"{"stage":"5-10","difficulty":"challenge"}"#,
};

const STAGES: EndpointSpec = EndpointSpec {
    path: "/api/enemies/stages",
    description: "敵が出るステージを逆引きする。敵の名前か、そのステージでの値(強襲などの倍率を入れた後)の範囲・状態異常などの条件を少なくとも1つ指定する。1件はステージ(難度別)×敵。1件ごとの応答が大きいので、最初は limit を小さくして total を見てから広げる",
    params: search_params!(
        [
            ParamSpec {
                name: "name",
                required: false,
                description: "敵の名前・id・図鑑番号(例: キッコウソウ)。完全一致があればそれだけ、無ければ部分一致",
                kind: ParamKind::Text,
            },
            DIFFICULTY_PARAM,
            ParamSpec {
                name: "stage_type",
                required: false,
                description: "ステージの種類。MAIN(本編) / SUB / ACTIVITY(イベント) / DAILY(曜日) / CAMPAIGN(殲滅作戦) / CLIMB_TOWER(保全駐在)など。全部は GET /api/enemies の stage_types",
                kind: ParamKind::Text,
            },
        ],
        STAGE_SERVER_PARAM,
        20
    ),
    path_params: &[],
    mcp_tool: "enemy_stages",

    example: r#"{"name":"キッコウソウ","limit":5}"#,
};

const ENDPOINTS: &[&EndpointSpec] = &[&INDEX, &FIND, &SEARCH, &DETAIL, &STAGE, &STAGES];

/// エンドポイントの定義（MCP のツールもここから作る）。
pub(crate) fn endpoints() -> &'static [&'static EndpointSpec] {
    ENDPOINTS
}

pub fn router<S>() -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    let inner = Router::new()
        .route("/", get(index))
        .route("/find", get(find))
        .route("/search", get(search))
        .route("/stage", get(stage))
        .route("/stages", get(stages))
        .route("/{id}", get(detail))
        .fallback(not_found);
    Router::new()
        // nest()の内側"/"は末尾スラッシュ無しにしか割り当たらないため、末尾スラッシュ付きも明示する。
        .route("/api/enemies/", get(index))
        .nest(PREFIX, inner)
}

async fn index() -> Json<Value> {
    let engine = EnemySearch::embedded();
    Json(json!({
        "name": "astesiabot 敵ステータス API",
        "description": "アークナイツの敵のステータス(ゲームデータの enemy_database と図鑑)を名前で調べたり、数値の範囲から逆引きしたり、ステージに出る敵とそこでの値を調べたりする",
        "note": NOTE,
        "notes": [
            "levels はレベルごとの数値。同じ敵でもステージによって使うレベルが違う(多くはレベル0、上位のステージでレベル1以上)",
            "grades は図鑑の評価(SS〜E)。範囲は grade_bands(min 以上 max 未満、max=null は上限なし)。attack_speed の評価は攻撃間隔(秒)で判定する",
            "attack_interval は攻撃間隔(秒) = base_attack_time × 100 ÷ attack_speed",
            "magic_resistance(術耐性)・ep_damage_resistance(損傷耐性)・ep_resistance(元素耐性)は 0〜100 の値。mass_level は重量",
            "immunities は効かない状態異常。talents は素質の生の値(例: Weakness.damage_resistance=0.8 は背面からのダメージ80%軽減)",
            "enemy_stage・enemy_stages の stats はステージでの値。modifiers が入れた倍率(op=add は加算、mul は乗算。mul が複数なら全部掛ける)、other_effects は計算に入れていない補正の生の値",
            "server=mainland の敵は日本版に未実装で、名前・説明が中国語",
            "エラー時は {error, did_you_mean?, usage?} を返す。did_you_mean は近い候補",
        ],
        "endpoints": ENDPOINTS.iter().map(|e| endpoint_usage(e)).collect::<Vec<_>>(),
        "mcp": crate::api::mcp::PATH,
        "stats": Stat::ALL.iter().map(|s| json!({ "key": s.key(), "label": s.label() })).collect::<Vec<_>>(),
        "immunities": IMMUNITY_KEYS,
        "level_types": LEVEL_TYPES,
        "apply_ways": APPLY_WAYS,
        "motions": MOTIONS,
        "grade_bands": engine.grade_bands(),
        "enemy_count": engine.len(),
        "difficulties": DIFFICULTIES,
        "stage_types": StageSearch::embedded().stage_types(),
        "stage_count": StageSearch::embedded().len(),
    }))
}

async fn find(Query(params): Params) -> ApiResult {
    check_params(&params, &FIND)?;
    let name = required(&params, "name", &FIND)?;
    let server = parse_server(&params, &FIND)?;
    let limit = parse_limit_up_to(&params, &FIND, FIND_DEFAULT_LIMIT, FIND_MAX_LIMIT)?;
    let engine = EnemySearch::embedded();
    let (total, found) = engine.find(name, server, limit);
    if found.is_empty() {
        return Err(ApiError::new(
            StatusCode::NOT_FOUND,
            format!("「{name}」という敵は見つかりませんでした"),
        )
        .with("did_you_mean", suggest(name, engine.names()))
        .with("usage", endpoint_usage(&FIND)));
    }
    Ok(Json(json!({
        "note": NOTE,
        "total": total,
        "enemies": found,
    })))
}

async fn detail(Path(id): Path<String>) -> ApiResult {
    let engine = EnemySearch::embedded();
    match engine.get(&id) {
        Some(enemy) => Ok(Json(json!({ "note": NOTE, "enemy": enemy }))),
        None => {
            // 名前を渡された場合も多いので、名前で引けるならそちらを案内する。
            let by_name: Vec<String> = engine
                .find_by_name(&id)
                .into_iter()
                .take(5)
                .map(|e| e.id)
                .collect();
            let mut error =
                ApiError::new(StatusCode::NOT_FOUND, format!("id「{id}」の敵はいません"))
                    .with("usage", endpoint_usage(&DETAIL));
            if !by_name.is_empty() {
                error = error
                    .with("did_you_mean", by_name)
                    .with("hint", format!("名前で探すなら {}?name={id}", FIND.path));
            }
            Err(error)
        }
    }
}

async fn search(Query(params): Params) -> ApiResult {
    check_params(&params, &SEARCH)?;
    let filter = parse_filter(&params, &SEARCH, SEARCH_DEFAULT_LIMIT)?;
    let result = EnemySearch::embedded().search(&filter);
    Ok(Json(json!({
        "note": NOTE,
        "total": result.total,
        "returned": result.hits.len(),
        "hits": result.hits,
    })))
}

async fn stage(Query(params): Params) -> ApiResult {
    check_params(&params, &STAGE)?;
    let query = required(&params, "stage", &STAGE)?;
    let filter = StageFilter {
        difficulty: parse_difficulty(&params, &STAGE)?,
        server: parse_server(&params, &STAGE)?,
        stage_type: None,
    };
    let limit = parse_limit_up_to(&params, &STAGE, STAGE_DEFAULT_LIMIT, STAGE_MAX_LIMIT)?;
    let engine = StageSearch::embedded();
    let detail = parse_bool(&params, &STAGE, "detail")?;
    let (total, found) = engine.find(query, &filter, detail, limit);
    if found.is_empty() {
        let mut error = ApiError::new(
            StatusCode::NOT_FOUND,
            format!("「{query}」というステージは見つかりませんでした"),
        );
        // 番号は合っていて難度・サーバーの条件で消えたのなら、番号の候補でなくそう伝える。
        let (elsewhere, _) = engine.find(query, &StageFilter::default(), false, 0);
        if elsewhere > 0 {
            error = error.with("hint", "difficulty / server を外すと見つかります");
        } else {
            error = error.with("did_you_mean", suggest(query, engine.names()));
        }
        return Err(error.with("usage", endpoint_usage(&STAGE)));
    }
    Ok(Json(json!({
        "note": STAGE_NOTE,
        "total": total,
        "returned": found.len(),
        "stages": found,
    })))
}

async fn stages(Query(params): Params) -> ApiResult {
    check_params(&params, &STAGES)?;
    let name = param(&params, "name");
    let filter = parse_filter(&params, &STAGES, STAGES_DEFAULT_LIMIT)?;
    if name.is_none() && !filter.has_condition() {
        return Err(bad_request(
            &STAGES,
            "敵の条件(name か、hp_min などの範囲・タイプ・状態異常・text)を1つ以上指定してください"
                .to_string(),
        ));
    }
    let engine = StageSearch::embedded();
    let stage_types = engine.stage_types();
    let stage_filter = StageFilter {
        difficulty: parse_difficulty(&params, &STAGES)?,
        server: parse_server(&params, &STAGES)?,
        stage_type: parse_choice(&params, &STAGES, "stage_type", &stage_types)?,
    };
    if let Some(name) = name {
        let enemies = EnemySearch::embedded();
        if enemies.find_by_name(name).is_empty() {
            return Err(ApiError::new(
                StatusCode::NOT_FOUND,
                format!("「{name}」という敵は見つかりませんでした"),
            )
            .with("did_you_mean", suggest(name, enemies.names()))
            .with("usage", endpoint_usage(&STAGES)));
        }
    }
    let result = engine.search(name, &filter, &stage_filter);
    Ok(Json(json!({
        "note": STAGE_NOTE,
        "total": result.total,
        "returned": result.hits.len(),
        "hits": result.hits,
    })))
}

async fn not_found(OriginalUri(uri): OriginalUri) -> ApiError {
    let path = uri.path();
    let paths = ENDPOINTS.iter().map(|e| e.path);
    ApiError::new(
        StatusCode::NOT_FOUND,
        format!("存在しないエンドポイントです: {path}"),
    )
    .with("did_you_mean", suggest(path, paths))
    .with(
        "endpoints",
        ENDPOINTS
            .iter()
            .map(|e| endpoint_usage(e))
            .collect::<Vec<_>>(),
    )
}

fn bad_request(endpoint: &EndpointSpec, message: String) -> ApiError {
    ApiError::new(StatusCode::BAD_REQUEST, message).with("usage", endpoint_usage(endpoint))
}

fn parse_limit_up_to(
    params: &HashMap<String, String>,
    endpoint: &EndpointSpec,
    default: usize,
    max: usize,
) -> Result<usize, ApiError> {
    match parse_limit(params, endpoint)? {
        Some(n) if n > max => Err(bad_request(
            endpoint,
            format!("limit は {max} までです: {n}"),
        )),
        Some(n) => Ok(n),
        None => Ok(default),
    }
}

fn parse_difficulty(
    params: &HashMap<String, String>,
    endpoint: &EndpointSpec,
) -> Result<Option<StageDifficulty>, ApiError> {
    let value = parse_choice(params, endpoint, "difficulty", &DIFFICULTIES)?;
    Ok(value.map(|v| {
        serde_json::from_value(Value::String(v)).expect("DIFFICULTIES は StageDifficulty の名前")
    }))
}

fn param<'a>(params: &'a HashMap<String, String>, name: &str) -> Option<&'a str> {
    params.get(name).map(|v| v.trim()).filter(|v| !v.is_empty())
}

fn parse_server(
    params: &HashMap<String, String>,
    endpoint: &EndpointSpec,
) -> Result<Option<EnemyServer>, ApiError> {
    match param(params, "server")
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        None => Ok(None),
        Some("global") => Ok(Some(EnemyServer::Global)),
        Some("mainland") => Ok(Some(EnemyServer::Mainland)),
        Some(other) => Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            format!("server は global か mainland です: {other}"),
        )
        .with("did_you_mean", suggest(other, ["global", "mainland"]))
        .with("usage", endpoint_usage(endpoint))),
    }
}

/// 決まった値の中から1つ(大文字小文字は問わない)。
fn parse_choice(
    params: &HashMap<String, String>,
    endpoint: &EndpointSpec,
    name: &str,
    choices: &[&str],
) -> Result<Option<String>, ApiError> {
    let Some(value) = param(params, name) else {
        return Ok(None);
    };
    match choices.iter().find(|c| c.eq_ignore_ascii_case(value)) {
        Some(c) => Ok(Some(c.to_string())),
        None => Err(bad_request(
            endpoint,
            format!("{name} は {} のどれかです: {value}", choices.join(" / ")),
        )
        .with("did_you_mean", suggest(value, choices.iter().copied()))),
    }
}

fn parse_immunities(
    params: &HashMap<String, String>,
    endpoint: &EndpointSpec,
    name: &str,
) -> Result<Vec<String>, ApiError> {
    let Some(value) = param(params, name) else {
        return Ok(Vec::new());
    };
    // 検索は敵とステージの組ごとにこの一覧をたどるので、同じ名前の繰り返しを残すと
    // 認証なしの公開 API で、クエリの長さに比例して重い検索をさせられる。
    let mut keys: Vec<String> = Vec::new();
    for item in value.split(',').map(str::trim).filter(|s| !s.is_empty()) {
        let key = IMMUNITY_KEYS
            .iter()
            .find(|k| k.eq_ignore_ascii_case(item))
            .ok_or_else(|| {
                bad_request(endpoint, format!("知らない状態異常です: {item}"))
                    .with("did_you_mean", suggest(item, IMMUNITY_KEYS))
                    .with("immunities", IMMUNITY_KEYS)
            })?;
        if !keys.iter().any(|k| k == key) {
            keys.push(key.to_string());
        }
    }
    Ok(keys)
}

fn parse_number(
    params: &HashMap<String, String>,
    endpoint: &EndpointSpec,
    name: &str,
) -> Result<Option<f64>, ApiError> {
    let Some(value) = param(params, name) else {
        return Ok(None);
    };
    match value.parse::<f64>() {
        Ok(v) if v.is_finite() => Ok(Some(v)),
        _ => Err(bad_request(endpoint, format!("{name} は数値です: {value}"))),
    }
}

fn parse_bool(
    params: &HashMap<String, String>,
    endpoint: &EndpointSpec,
    name: &str,
) -> Result<bool, ApiError> {
    match param(params, name).map(str::to_ascii_lowercase).as_deref() {
        None | Some("false") => Ok(false),
        Some("true") => Ok(true),
        Some(other) => Err(bad_request(
            endpoint,
            format!("{name} は true か false です: {other}"),
        )),
    }
}

fn parse_filter(
    params: &HashMap<String, String>,
    endpoint: &EndpointSpec,
    default_limit: usize,
) -> Result<EnemyFilter, ApiError> {
    let mut ranges = Vec::new();
    for stat in Stat::ALL {
        let min = parse_number(params, endpoint, &format!("{}_min", stat.key()))?;
        let max = parse_number(params, endpoint, &format!("{}_max", stat.key()))?;
        if let (Some(lo), Some(hi)) = (min, max) {
            if lo > hi {
                return Err(bad_request(
                    endpoint,
                    format!(
                        "{key}_min({lo}) が {key}_max({hi}) より大きいです",
                        key = stat.key()
                    ),
                ));
            }
        }
        if min.is_some() || max.is_some() {
            ranges.push((stat, min, max));
        }
    }
    let stat_keys = || Stat::ALL.iter().map(|s| s.key());
    let sort = match param(params, "sort") {
        None => None,
        Some(key) => Some(Stat::from_key(key).ok_or_else(|| {
            bad_request(endpoint, format!("sort に使えない名前です: {key}"))
                .with("did_you_mean", suggest(key, stat_keys()))
        })?),
    };
    let desc =
        parse_choice(params, endpoint, "order", &["asc", "desc"])?.as_deref() == Some("desc");
    let limit = parse_limit_up_to(params, endpoint, default_limit, SEARCH_MAX_LIMIT)?;
    Ok(EnemyFilter {
        ranges,
        level_type: parse_choice(params, endpoint, "level_type", &LEVEL_TYPES)?,
        apply_way: parse_choice(params, endpoint, "apply_way", &APPLY_WAYS)?,
        motion: parse_choice(params, endpoint, "motion", &MOTIONS)?,
        affected_by: parse_immunities(params, endpoint, "affected_by")?,
        immune_to: parse_immunities(params, endpoint, "immune_to")?,
        text: param(params, "text").map(str::to_string),
        server: parse_server(params, endpoint)?,
        include_hidden: parse_bool(params, endpoint, "include_hidden")?,
        sort: sort.map(|s| (s, desc)),
        limit: Some(limit),
    })
}
