-- 令和9年分以後の青色申告特別控除（令和8年法律第12号。租税特別措置法25条の2）。正本は domain の seed/tax-parameters.ts
-- 令和8年分までの 3 行に適用終了日を付け、令和9年分からの 3 行（最大75万・標準65万・基本10万）を足す。55万の区分はなくなる
-- 出典: 国税庁「75万円の青色申告特別控除を適用しましょう！【令和9年分確定申告から適用】」
UPDATE `tax_parameters` SET `effective_to` = '2026-12-31'
	WHERE `key` IN ('BLUE_DEDUCTION_MAX', 'BLUE_DEDUCTION_STANDARD', 'BLUE_DEDUCTION_BASIC')
	AND `effective_from` = '2020-01-01' AND `effective_to` IS NULL;--> statement-breakpoint
INSERT INTO `tax_parameters` (`key`, `effective_from`, `effective_to`, `value`, `source_url`) VALUES
	('BLUE_DEDUCTION_MAX', '2027-01-01', NULL, 750000, 'https://www.nta.go.jp/taxes/shiraberu/shinkoku/kojin_jigyo/0026007-003_02.pdf'),
	('BLUE_DEDUCTION_STANDARD', '2027-01-01', NULL, 650000, 'https://www.nta.go.jp/taxes/shiraberu/shinkoku/kojin_jigyo/0026007-003_02.pdf'),
	('BLUE_DEDUCTION_BASIC', '2027-01-01', NULL, 100000, 'https://www.nta.go.jp/taxes/shiraberu/shinkoku/kojin_jigyo/0026007-003_02.pdf');
