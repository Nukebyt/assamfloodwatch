# Assam flood watch

Flood facts for Majuli, Lakhimpur and Dhemaji (Assam): how often your place has flooded since 2017 from Sentinel-1 radar, a 7-day river-flow outlook and flood history by revenue circle. Not an official warning.

**Not an official warning.** This is an experimental, automatically computed project. For
warnings follow [ASDMA](https://asdma.assam.gov.in) and [CWC](https://ffs.india-water.gov.in).

## Pages

- **My place** (`index.html`): tap or search a village. Shows how often it flooded since 2017,
  in which months, how close the river has come, what the river is doing, and the satellite
  passes that saw water there.
- **7-day outlook** (`outlook.html`): flood chance per 240 m square from river-flow forecasts
  and the satellite history, plus replays of past floods.
- **Flood history** (`atlas.html`): per revenue circle, years flooded, worst year, people in
  often-flooded places and riverbank change.

## Limits

- Radar passes every 6 to 12 days give snapshots; floods between passes can be missed.
- Open water only: flooding under crops, trees or buildings is under-shown, and rice fields
  flooded for planting can look like flood.
- Coverage is all of Majuli, almost all of Lakhimpur and about a fifth of Dhemaji district.
- The river forecast is not updated automatically. The pages say when it is out of date.

## About this repository

Built static files only (no build step), generated from a separate analysis project. Do not
edit by hand: changes are overwritten on the next build. Served as is by Netlify.

## Licence

The code (HTML, JavaScript and CSS) is released under the [MIT licence](LICENSE). The data
files are derived from public sources that keep their own terms: OPERA RTC-S1 (NASA/ASF),
GloFAS v4 (Copernicus EMS, via Open-Meteo), GHS-POP (JRC), ESA WorldCover 2021, HydroBASINS,
GPM IMERG (NASA), geoBoundaries and OpenStreetMap contributors. Map tiles come from
OpenStreetMap and Sentinel-2 cloudless by EOX (CC BY-NC-SA 4.0, non-commercial).

## Contact

priyanuj.bx5@gmail.com
