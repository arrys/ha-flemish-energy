# Release notes

## v0.4.40

- Supplies the required grid cost-adjustment field when configuring native Energy.

## v0.4.39

- Adds an administrator action to connect Home Assistant Energy to the same dated Fluvius meter readings as Energy & Costs.

## v0.4.38

- Handles empty date ranges in usage cards and keeps archive backfills out of the live cumulative sensors. Adds an administrator action for correcting a verified Recorder jump.

## v0.4.37

- Provides Home Assistant action descriptions for ENGIE history imports and bill history diagnostics.

## v0.4.36

- Uses the native Home Assistant Energy date-range card with navigation arrows and applies its inclusive range across bill and usage panels.

## v0.4.35

- Replaces the period list with a date picker and keeps Year, Month and Day modes on the shared control.

## v0.4.34

- Adds one shared Year, Month and Day selector for the total bill, usage and tariff history.

## v0.4.33

- Keeps the total bill card visible when ENGIE tariff history is available.

## v0.4.32

- Shares Year, Month and Day controls across usage and tariff charts and removes hourly and quarter-hour bill views.

## v0.4.31

- Removes the ENGIE comparison panel and replaces the rolling bill view with calendar periods and available meter intervals.

## v0.4.30

- Exposes supplier gas comparison windows and rendered comparison content in administrator diagnostics.

## v0.4.29

- Compares ENGIE and Fluvius gas at identical reporting boundaries and reports daily electricity differences.

## v0.4.28

- Checks daily ENGIE history as well as hourly readings and consolidates the results into one dashboard comparison.

## v0.4.27

- Reports partial supplier data separately and excludes it from exact meter comparisons.

## v0.4.26

- Reports ENGIE source and actual row counts and requests historical agreement data without importing simulated readings.

## v0.4.25

- Adds the administrator action `flemish_energy.import_engie_history` to import supplier hours and reported amounts for matching meters. The end date is exclusive. ENGIE readings are stored separately from the Fluvius billing ledger.

## v0.4.24

- Shows an upcoming 30-day forecast in the rolling view and reserves the year-end total for the yearly view.

## v0.4.23

- Shows month-end and year-end bill forecasts using recent consumption and comparable prior-year readings when available.

## v0.4.22

- Backfills native intervals when daily summaries are missing on Brussels clock-change days.

## v0.4.21

- Adds an administrator-only action to inspect the daily inputs and peaks used by the bill card.

## v0.4.20

- Backfills daily Fluvius readings for bill estimates and aligns gas history with the 06:00 gas-day boundary. Shows per-meter coverage.

## v0.4.19

- Adds calendar-month and calendar-year bill estimates with ENGIE welcome discounts, plus hourly and quarter-hour usage costs.

## v0.4.18

- Shows the combined bill estimate and both subtotals up front, accepts zero annual gas usage, and retains complete zero-usage gas days.

## v0.4.17

- Adds an opt-in total bill estimate for the February 2026 ENGIE Easy Vast tariff and Fluvius Zenne-Dijle, with an itemized breakdown for electricity and gas.

## v0.4.16

- Replaces the monthly electricity peak table with a 12-month Fluvius bar chart.

## v0.4.15

- Adds an interactive gas usage and cost chart with 7-, 30-, and 90-day ranges and gaps for missing readings or rates.

## v0.4.14

- Shows Fluvius monthly import peaks and ENGIE tariff history.
- Prices past electricity readings using the recorded daily tariffs, leaving gaps for dates without rate history.

## v0.4.13

- Adds 7-, 30-, and 90-day ranges for the electricity chart and its complete-day totals.

## v0.4.12

- Shows 30-day import cost, export compensation, net cost, and the number of complete days used.

## v0.4.11

- Combines kWh and euro estimates on one interactive chart with separate axes.
- Switches between day/night detail and totals on the same card.

## v0.4.10

- Charts 30 days of day and night import costs and export compensation with gaps for incomplete readings.
- Adds a Grid totals view that groups day and night consumption and injection.

## v0.4.9

- Shows 30 days of day and night import costs and export compensation, using the Fluvius ledger to leave gaps for incomplete days.
- Removes duplicate electricity estimates and the separate rate list from Energy & Costs.

## v0.4.8

- Keeps recent all-zero electricity days out of automatic cost estimates while Fluvius may still revise them.

## v0.4.7

- Resolves the tariff table from the meter EAN if the saved ENGIE rate entity was renamed and there is only one matching agreement.

## v0.4.6

- Shows estimated import cost and export compensation in euros, split by peak and off-peak tariff for the same published day.

## v0.4.5

- Fixes the dashboard load error when looking up the related electricity statistics in Home Assistant Recorder.

## v0.4.4

- Combines import and export for each Fluvius electricity meter in a chart with day and night tariff series, alongside matching current ENGIE rates.

## v0.4.3

- Separates Fluvius sign-in, meter setup, and energy provider selection. New estimates are named **Energy** by default.
- Links a Pidpa cumulative water sensor and shows its meter reading and daily usage in Energy & Costs.

## v0.4.2

- Adds a step-by-step Fluvius-first setup with an **Add another meter** option that reuses the account login before continuing to ENGIE.

## v0.4.1

- Continues from a saved Fluvius meter to the estimate checks.
- Discovers available ENGIE rates and finds the latest usable Fluvius day through Home Assistant.
- Shows the source names in the preview and preserves fixed offsets for existing estimates.

## v0.4.0

- Imports Mijn Fluvius meter history directly from Flemish Energy, with a guided connection test and reauthentication.
- Adds integration icons and a wordmark for Home Assistant.
- Builds the GitLab Pages documentation with Sphinx, MyST, and the Read the Docs theme.

## v0.3.0

- Adds the Energy & Costs dashboard automatically after the first verified estimate is saved.
- Shows 30-day charts for the selected Fluvius statistics alongside current-rate estimates.
- Includes an installation guide and troubleshooting, a GitLab Pages build, and a tagged release pipeline with a downloadable integration archive.
