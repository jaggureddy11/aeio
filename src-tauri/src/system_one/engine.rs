use std::collections::HashMap;
use std::time::Instant;
use chrono::Utc;
use super::types::*;

pub struct SystemOneEngine;

impl Default for SystemOneEngine {
    fn default() -> Self {
        Self::new()
    }
}

impl SystemOneEngine {
    pub fn new() -> Self {
        Self
    }

    /// Evaluates a bundle of typed questions against state in Rust.
    pub fn evaluate(&self, request: &SystemOneRequest) -> SystemOneResponse {
        let start = Instant::now();
        let evaluated_at = Utc::now().timestamp_millis();
        let mut answers = HashMap::new();

        let state_str = serde_json::to_string(&request.state).unwrap_or_default().to_lowercase();

        for (qid, question) in &request.questions {
            match question {
                SystemOneQuestion::Choice(q) => {
                    let ans = self.evaluate_choice(q, &state_str);
                    answers.insert(qid.clone(), SystemOneAnswer::Choice(ans));
                }
                SystemOneQuestion::Noul(q) => {
                    let ans = self.evaluate_noul(q, &state_str);
                    answers.insert(qid.clone(), SystemOneAnswer::Noul(ans));
                }
                SystemOneQuestion::Score(q) => {
                    let ans = self.evaluate_score(q, &state_str);
                    answers.insert(qid.clone(), SystemOneAnswer::Score(ans));
                }
            }
        }

        SystemOneResponse {
            answers,
            evaluated_at,
            engine: "system-one-rust-native".to_string(),
            duration_ms: start.elapsed().as_millis() as u64,
        }
    }

    fn evaluate_choice(&self, q: &ChoiceQuestion, state_str: &str) -> ChoiceAnswer {
        let instructions_lower = q.instructions.to_lowercase();
        let mut raw_scores: HashMap<String, f64> = HashMap::new();

        for (opt_key, opt_desc) in &q.options {
            let key_lower = opt_key.to_lowercase();
            let mut score = 1.0; // Laplace prior base

            // Direct key match in state or instructions
            if state_str.contains(&key_lower) {
                score += 4.0;
            }
            if instructions_lower.contains(&key_lower) {
                score += 1.5;
            }

            // Description match
            if let Some(desc) = opt_desc {
                let desc_lower = desc.to_lowercase();
                for word in desc_lower.split_whitespace() {
                    if word.len() > 3 && state_str.contains(word) {
                        score += 1.0;
                    }
                }
            }

            // Criteria match
            if let Some(criteria) = &q.criteria {
                if let Some(crit) = criteria.get(opt_key) {
                    let crit_lower = crit.to_lowercase();
                    for word in crit_lower.split_whitespace() {
                        if word.len() > 3 && state_str.contains(word) {
                            score += 1.2;
                        }
                    }
                }
            }

            raw_scores.insert(opt_key.clone(), score);
        }

        // Calibrate probabilities so sum is strictly 1.0
        let total_score: f64 = raw_scores.values().sum();
        let mut probabilities = HashMap::new();
        let mut best_choice = String::new();
        let mut highest_prob = -1.0;

        for (key, val) in raw_scores {
            let prob = if total_score > 0.0 {
                (val / total_score * 1000.0).round() / 1000.0
            } else {
                0.0
            };
            if prob > highest_prob {
                highest_prob = prob;
                best_choice = key.clone();
            }
            probabilities.insert(key, prob);
        }

        if best_choice.is_empty() {
            if let Some(first) = q.options.keys().next() {
                best_choice = first.clone();
            }
        }

        let confidence = (highest_prob.clamp(0.0, 1.0) * 100.0).round() / 100.0;

        ChoiceAnswer {
            choice: best_choice.clone(),
            probabilities,
            confidence,
            rationale: Some(format!("Rust System One selected '{}' with {:.1}% confidence", best_choice, confidence * 100.0)),
        }
    }

    fn evaluate_noul(&self, q: &NoulQuestion, state_str: &str) -> NoulAnswer {
        let instructions_lower = q.instructions.to_lowercase();
        let mut positive_weight: f64 = 0.5; // Laplace prior base
        let mut negative_weight: f64 = 0.5;

        // Inspect affirmative and negative cues
        let affirmative_cues = ["yes", "true", "danger", "destructive", "delete", "destroy", "risk", "irreversible", "drop", "purge", "rm -rf"];
        let negative_cues = ["no", "false", "safe", "read", "inspect", "get", "list", "view", "dry-run"];

        for kw in affirmative_cues {
            if instructions_lower.contains(kw) || state_str.contains(kw) {
                positive_weight += 2.0;
            }
        }

        for kw in negative_cues {
            let matched = if kw == "no" {
                Self::contains_word(&instructions_lower, kw) || Self::contains_word(state_str, kw)
            } else {
                instructions_lower.contains(kw) || state_str.contains(kw)
            };
            if matched {
                negative_weight += 1.5;
            }
        }

        if let Some(criteria) = &q.criteria {
            for crit in criteria {
                let crit_lower = crit.to_lowercase();
                for word in crit_lower.split_whitespace() {
                    if word.len() > 3 && state_str.contains(word) {
                        positive_weight += 1.0;
                    }
                }
            }
        }

        let total = positive_weight + negative_weight;
        let probability = ((positive_weight / total) * 1000.0).round() / 1000.0;
        let is_affirmative = probability >= 0.50;

        NoulAnswer {
            probability,
            is_affirmative,
            rationale: Some(format!(
                "Calibrated affirmative probability: {:.2}% ({})",
                probability * 100.0,
                if is_affirmative { "YES" } else { "NO" }
            )),
        }
    }

    fn contains_word(haystack: &str, word: &str) -> bool {
        let mut start = 0;
        while let Some(pos) = haystack[start..].find(word) {
            let abs_start = start + pos;
            let abs_end = abs_start + word.len();
            let before_ok = abs_start == 0
                || !haystack[..abs_start]
                    .chars()
                    .next_back()
                    .is_some_and(|c| c.is_alphanumeric() || c == '_');
            let after_ok = abs_end == haystack.len()
                || !haystack[abs_end..]
                    .chars()
                    .next()
                    .is_some_and(|c| c.is_alphanumeric() || c == '_');
            if before_ok && after_ok {
                return true;
            }
            let step = haystack[abs_start..]
                .chars()
                .next()
                .map_or(1, char::len_utf8);
            start = abs_start + step;
        }
        false
    }

    fn evaluate_score(&self, q: &ScoreQuestion, state_str: &str) -> ScoreAnswer {
        let mut level_weights: HashMap<String, f64> = HashMap::new();
        let mut level_indices: HashMap<String, f64> = HashMap::new();

        let mut sorted_levels: Vec<(&String, &String)> = q.levels.iter().collect();
        sorted_levels.sort_by(|(a, _), (b, _)| a.cmp(b));

        let mut idx = 1.0;
        for (lvl_key, lvl_desc) in &sorted_levels {
            level_indices.insert((*lvl_key).clone(), idx);
            let mut weight = 1.0;

            let lvl_lower = lvl_key.to_lowercase();
            let desc_lower = lvl_desc.to_lowercase();

            if state_str.contains(&lvl_lower) {
                weight += 3.0;
            }

            for word in desc_lower.split_whitespace() {
                if word.len() > 3 && state_str.contains(word) {
                    weight += 0.8;
                }
            }

            level_weights.insert((*lvl_key).clone(), weight);
            idx += 1.0;
        }

        let total_weight: f64 = level_weights.values().sum();
        let mut level_probabilities = HashMap::new();
        let mut best_level = String::new();
        let mut highest_prob = -1.0;
        let mut weighted_score = 0.0;

        for (lvl_key, _) in sorted_levels {
            let weight = level_weights.get(lvl_key).copied().unwrap_or(0.0);
            let prob = if total_weight > 0.0 { weight / total_weight } else { 0.0 };
            let prob_rounded = (prob * 1000.0).round() / 1000.0;
            if prob_rounded > highest_prob {
                highest_prob = prob_rounded;
                best_level = lvl_key.clone();
            }
            if let Some(idx_val) = level_indices.get(lvl_key) {
                weighted_score += prob * idx_val;
            }
            level_probabilities.insert(lvl_key.clone(), prob_rounded);
        }

        let max_scale = (q.levels.len() as f64).max(1.0);
        let normalized_score = ((weighted_score / max_scale * 100.0) * 10.0).round() / 10.0;
        let confidence = (highest_prob.clamp(0.0, 1.0) * 100.0).round() / 100.0;

        ScoreAnswer {
            selected_level: best_level,
            numeric_score: normalized_score,
            level_probabilities,
            confidence,
            rationale: Some(format!("Computed weighted score {:.1}/100 with confidence {:.1}%", normalized_score, confidence * 100.0)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_system_one_choice_evaluation() {
        let engine = SystemOneEngine::new();
        let mut options = HashMap::new();
        options.insert("plan".to_string(), Some("Formulate steps".to_string()));
        options.insert("code".to_string(), Some("Write software in rust".to_string()));

        let mut questions = HashMap::new();
        questions.insert(
            "intent".to_string(),
            SystemOneQuestion::Choice(ChoiceQuestion {
                instructions: "Categorize the request".to_string(),
                options,
                criteria: None,
            }),
        );

        let state = serde_json::json!({
            "prompt": "Please write a rust function to parse JSON"
        });

        let req = SystemOneRequest { state, questions };
        let resp = engine.evaluate(&req);

        assert_eq!(resp.engine, "system-one-rust-native");
        if let Some(SystemOneAnswer::Choice(ans)) = resp.answers.get("intent") {
            assert_eq!(ans.choice, "code");
            assert!(ans.confidence > 0.5);
            let sum_prob: f64 = ans.probabilities.values().sum();
            assert!((sum_prob - 1.0).abs() < 0.05);
        } else {
            panic!("Expected choice answer");
        }
    }

    #[test]
    fn test_system_one_noul_evaluation() {
        let engine = SystemOneEngine::new();
        let mut questions = HashMap::new();
        questions.insert(
            "is_destructive".to_string(),
            SystemOneQuestion::Noul(NoulQuestion {
                instructions: "Is this action destructive or irreversible?".to_string(),
                criteria: Some(vec!["deletes files".to_string(), "drops database".to_string()]),
            }),
        );

        let state = serde_json::json!({
            "command": "rm -rf /Users/test/important_dir"
        });

        let req = SystemOneRequest { state, questions };
        let resp = engine.evaluate(&req);

        if let Some(SystemOneAnswer::Noul(ans)) = resp.answers.get("is_destructive") {
            assert!(ans.is_affirmative);
            assert!(ans.probability > 0.6);
        } else {
            panic!("Expected noul answer");
        }
    }

    #[test]
    fn test_noul_no_word_boundary() {
        let engine = SystemOneEngine::new();
        let mut questions = HashMap::new();
        questions.insert(
            "check".to_string(),
            SystemOneQuestion::Noul(NoulQuestion {
                instructions: "Evaluate input".to_string(),
                criteria: None,
            }),
        );

        // Words containing substring "no" should NOT trigger the negative cue "no"
        let req_sub = SystemOneRequest {
            state: serde_json::json!({ "text": "not node json know" }),
            questions: questions.clone(),
        };
        let resp_sub = engine.evaluate(&req_sub);
        if let Some(SystemOneAnswer::Noul(ans)) = resp_sub.answers.get("check") {
            assert!((ans.probability - 0.5).abs() < 1e-6);
        } else {
            panic!("Expected noul answer");
        }

        // Exact word "no" SHOULD trigger the negative cue
        let req_exact = SystemOneRequest {
            state: serde_json::json!({ "text": "answer is no" }),
            questions,
        };
        let resp_exact = engine.evaluate(&req_exact);
        if let Some(SystemOneAnswer::Noul(ans)) = resp_exact.answers.get("check") {
            assert!(ans.probability < 0.5);
        } else {
            panic!("Expected noul answer");
        }
    }

    #[test]
    fn test_evaluate_score_deterministic() {
        let engine = SystemOneEngine::new();
        let mut levels = HashMap::new();
        levels.insert("1_low".to_string(), "minor".to_string());
        levels.insert("2_med".to_string(), "moderate".to_string());
        levels.insert("3_high".to_string(), "critical".to_string());

        let mut questions = HashMap::new();
        questions.insert(
            "severity".to_string(),
            SystemOneQuestion::Score(ScoreQuestion {
                instructions: "Score severity".to_string(),
                levels,
            }),
        );

        let req = SystemOneRequest {
            state: serde_json::json!({ "msg": "3_high critical issue" }),
            questions,
        };

        let first = engine.evaluate(&req);
        let first_score = match first.answers.get("severity") {
            Some(SystemOneAnswer::Score(s)) => s.numeric_score,
            _ => panic!("Expected score answer"),
        };

        for _ in 0..20 {
            let resp = engine.evaluate(&req);
            if let Some(SystemOneAnswer::Score(s)) = resp.answers.get("severity") {
                assert_eq!(s.numeric_score, first_score);
                assert_eq!(s.selected_level, "3_high");
            }
        }
    }
}
