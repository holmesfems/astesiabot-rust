//! 理性価値の定数表（`data/risei/const_values.yaml`）の読み込み。
//! 値は数か式で書け、式は読み込むときに計算する。式の書き方は YAML の先頭のコメントを参照。

use super::Error;
use serde::Deserialize;
use std::collections::HashMap;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ConstValuesFile {
    係数: HashMap<String, Formula>,
    理性価値: HashMap<String, Formula>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Formula {
    Number(f64),
    Text(String),
}

/// YAML の文字列から、アイテム名→理性価値の表を作る（係数は含めない）。
pub fn parse_const_values(yaml: &str) -> Result<HashMap<String, f64>, Error> {
    let file: ConstValuesFile = serde_saphyr::from_str(yaml)?;
    if let Some(name) = file.係数.keys().find(|k| file.理性価値.contains_key(*k)) {
        return Err(format!("「{name}」が係数と理性価値の両方にあります").into());
    }
    let mut resolver = Resolver {
        file: &file,
        done: HashMap::new(),
        in_progress: Vec::new(),
    };
    // 使われていない係数の書き間違いも見つける
    for name in file.係数.keys() {
        resolver.value_of(name)?;
    }
    file.理性価値
        .keys()
        .map(|name| Ok((name.clone(), resolver.value_of(name)?)))
        .collect()
}

struct Resolver<'a> {
    file: &'a ConstValuesFile,
    done: HashMap<&'a str, f64>,
    /// 計算の途中の名前。循環参照を見つけるために持つ。
    in_progress: Vec<&'a str>,
}

impl<'a> Resolver<'a> {
    fn value_of(&mut self, name: &str) -> Result<f64, Error> {
        if let Some(value) = self.done.get(name) {
            return Ok(*value);
        }
        let file = self.file;
        let (name, formula) = file
            .理性価値
            .get_key_value(name)
            .or_else(|| file.係数.get_key_value(name))
            .ok_or_else(|| format!("「{name}」は定義されていません"))?;
        if self.in_progress.contains(&name.as_str()) {
            return Err(format!("「{name}」が自分自身を参照しています").into());
        }
        let value = match formula {
            Formula::Number(value) => *value,
            Formula::Text(text) => {
                self.in_progress.push(name);
                let value = Parser {
                    rest: text,
                    resolver: self,
                }
                .parse()
                .map_err(|e| format!("{name}: {text}: {e}"))?;
                self.in_progress.pop();
                value
            }
        };
        if !value.is_finite() {
            return Err(format!("「{name}」の値が数になりません").into());
        }
        self.done.insert(name, value);
        Ok(value)
    }
}

/// 式を左から読みながら計算する。
struct Parser<'s, 'r, 'a> {
    rest: &'s str,
    resolver: &'r mut Resolver<'a>,
}

impl Parser<'_, '_, '_> {
    fn parse(mut self) -> Result<f64, Error> {
        let value = self.sum()?;
        if !self.rest.trim_start().is_empty() {
            return Err(self.unexpected());
        }
        Ok(value)
    }

    fn sum(&mut self) -> Result<f64, Error> {
        let mut value = self.product()?;
        loop {
            if self.eat('+') {
                value += self.product()?;
            } else if self.eat('-') {
                value -= self.product()?;
            } else {
                return Ok(value);
            }
        }
    }

    fn product(&mut self) -> Result<f64, Error> {
        let mut value = self.atom()?;
        loop {
            if self.eat('*') {
                value *= self.atom()?;
            } else if self.eat('/') {
                value /= self.atom()?;
            } else {
                return Ok(value);
            }
        }
    }

    fn atom(&mut self) -> Result<f64, Error> {
        if self.eat('(') {
            let value = self.sum()?;
            if !self.eat(')') {
                return Err(self.unexpected());
            }
            return Ok(value);
        }
        if self.eat('「') {
            let (name, rest) = self.rest.split_once('」').ok_or("」がありません")?;
            self.rest = rest;
            return self.resolver.value_of(name);
        }
        let end = self
            .rest
            .find(|c: char| !c.is_ascii_digit() && c != '.')
            .unwrap_or(self.rest.len());
        let value = self.rest[..end].parse().map_err(|_| self.unexpected())?;
        self.rest = &self.rest[end..];
        Ok(value)
    }

    fn eat(&mut self, c: char) -> bool {
        self.rest = self.rest.trim_start();
        match self.rest.strip_prefix(c) {
            Some(rest) => {
                self.rest = rest;
                true
            }
            None => false,
        }
    }

    fn unexpected(&self) -> Error {
        match self.rest.trim_start() {
            "" => "式が途中で終わっています".into(),
            rest => format!("「{rest}」の所が読めません").into(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn load(factors: &str, values: &str) -> Result<HashMap<String, f64>, Error> {
        parse_const_values(&format!("係数: {{{factors}}}\n理性価値:\n{values}"))
    }

    fn eval(formula: &str) -> Result<f64, String> {
        load("K: 3", &format!("  X: {formula}\n  10回+券: 4"))
            .map(|values| values["X"])
            .map_err(|e| e.to_string())
    }

    #[test]
    fn formulas_follow_the_usual_order_of_operations() {
        for (formula, expected) in [
            ("5", 5.0),
            ("0.5", 0.5),
            ("1+2*3", 7.0),
            ("(1 + 2) * 3", 9.0),
            ("10-3-2", 5.0),
            ("24/4/2", 3.0),
            ("2*(1 - 「K」/6)", 1.0),
            ("「10回+券」*2 + 「K」", 11.0),
        ] {
            assert_eq!(eval(formula), Ok(expected), "{formula}");
        }
    }

    #[test]
    fn references_can_point_forward_and_chain() {
        let values = load("", "  A: 「B」+1\n  B: 「C」*2\n  C: 5").unwrap();
        assert_eq!((values["A"], values["B"], values["C"]), (11.0, 10.0, 5.0));
    }

    #[test]
    fn factors_are_not_items() {
        let values = load("K: 3", "  A: 「K」").unwrap();
        assert_eq!(values, HashMap::from([("A".to_string(), 3.0)]));
    }

    #[test]
    fn mistakes_are_errors_that_name_the_cause() {
        for (formula, cause) in [
            ("「無い名前」*2", "「無い名前」は定義されていません"),
            ("「X」+1", "自分自身を参照"),
            ("1/0", "数になりません"),
            ("1+", "途中で終わって"),
            ("(1+2", "途中で終わって"),
            ("1+2)", "「)」の所が読めません"),
            ("2 3", "「3」の所が読めません"),
            ("2×3", "「×3」の所が読めません"),
            ("1.2.3", "「1.2.3」の所が読めません"),
            ("「K*2", "」がありません"),
        ] {
            let error = eval(formula).unwrap_err();
            assert!(error.contains(cause), "{formula}: {error}");
            assert!(error.contains('X'), "どのアイテムか分からない: {error}");
        }
    }

    #[test]
    fn circular_references_are_errors() {
        assert!(load("", "  A: 「B」\n  B: 「C」\n  C: 「A」").is_err());
    }

    #[test]
    fn broken_factors_are_errors_even_when_unused() {
        assert!(load("K: 1+", "  A: 1").is_err());
        assert!(load("A: 1", "  A: 1").is_err());
    }
}
