import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from import_dictionary import compact


class DictionaryImportTests(unittest.TestCase):
    def test_nested_translation_examples_and_forms_survive_import(self):
        source = {"word": "bank", "pos": "noun", "forms": [{"form": "banks", "tags": ["plural"]}],
                  "senses": [{"id": "financial", "glosses": ["A financial institution."],
                              "translations": [{"code": "vi", "word": "ngân hàng", "sense": "institution"}],
                              "examples": [{"text": "I went to the bank.", "translation": "Tôi đến ngân hàng.", "ref": "Example source"}]},
                             {"glosses": ["The edge of a river."]}]}
        result = compact(source)
        self.assertEqual(result["senses"][0]["vi"][0]["word"], "ngân hàng")
        self.assertEqual(result["senses"][1]["vi"], [])
        self.assertEqual(result["senses"][0]["example_details"][0]["ref"], "Example source")
        self.assertEqual(result["forms"][0]["form"], "banks")

    def test_ambiguous_or_unlabeled_translations_are_not_guessed(self):
        source = {"word": "test", "senses": [{"glosses": ["A test."]}, {"glosses": ["A test."]}],
                  "translations": [{"code": "vi", "word": "thử", "sense": "a test"}, {"code": "vi", "word": "kiểm tra"}]}
        result = compact(source)
        self.assertTrue(all(s["vi"] == [] for s in result["senses"]))
        self.assertEqual(len(result["vi"]), 2)

    def test_form_of_is_structured(self):
        result = compact({"word": "went", "senses": [{"glosses": ["simple past of go"], "form_of": [{"word": "go"}]}]})
        self.assertEqual(result["senses"][0]["form_of"][0]["word"], "go")

    def test_ambiguous_postprocessed_translation_stays_in_context_group(self):
        source = {"word": "bank", "senses": [{"glosses": ["Financial institution."]},
                  {"glosses": ["A branch of a bank."], "translations": [{"code": "vi", "word": "ngân hàng", "sense": "institution", "_dis1": "40 51 9"}]}]}
        result = compact(source)
        self.assertTrue(all(not s["vi"] for s in result["senses"]))
        self.assertEqual(result["vi"][0], {"word": "ngân hàng", "sense": "institution"})


if __name__ == "__main__":
    unittest.main()
