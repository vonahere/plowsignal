// Data sources. Everything here is public and visible to visitors: never put an API key in this file.
// For a paid Open-Meteo plan, point the two Open-Meteo URLs at a small server that adds the key.
window.PS = window.PS || {};
PS.config = {
  zipUrl: 'https://api.zippopotam.us/us/',
  forecastUrl: 'https://api.open-meteo.com/v1/forecast',
  ensembleUrl: 'https://ensemble-api.open-meteo.com/v1/ensemble',
  alertsUrl: 'https://api.weather.gov/alerts/active',
  pointsUrl: 'https://api.weather.gov/points/',
  timeoutMs: 20000,
  models: [
    { id: 'ncep_nbm_conus', name: 'NBM', by: 'NOAA blend', kind: 'physics' },
    { id: 'gfs_hrrr', name: 'HRRR', by: 'NOAA short range', kind: 'physics' },
    { id: 'ncep_rrfs_conus', name: 'RRFS', by: 'NOAA high detail', kind: 'physics' },
    { id: 'gfs_global', name: 'GFS', by: 'NOAA', kind: 'physics' },
    { id: 'ecmwf_ifs', name: 'ECMWF IFS', by: 'Europe', kind: 'physics' },
    { id: 'gem_seamless', name: 'GEM', by: 'Canada', kind: 'physics' },
    { id: 'icon_seamless', name: 'ICON', by: 'Germany', kind: 'physics' },
    { id: 'ecmwf_aifs025_single', name: 'AIFS', by: 'ECMWF', kind: 'ai' },
    { id: 'ncep_aigfs025', name: 'AIGFS', by: 'NOAA', kind: 'ai' },
    // Published only as the average of its runs, and only by the ensemble API.
    { id: 'google_weathernext3_ensemble_mean', name: 'WeatherNext 3', by: 'Google', kind: 'ai', from: 'ensemble' }
  ],
  // suffix = how each system's members are labelled in the combined response
  ensembles: [
    { id: 'ecmwf_ifs025', suffix: 'ecmwf_ifs025_ensemble', name: 'ECMWF ENS' },
    { id: 'gfs025', suffix: 'ncep_gefs025', name: 'GEFS' },
    { id: 'ecmwf_aifs025', suffix: 'ecmwf_aifs025_ensemble', name: 'AIFS ENS (AI)' },
    { id: 'ncep_aigefs025', suffix: 'ncep_aigefs025', name: 'AIGEFS (AI)' },
    { id: 'google_weathernext2_ensemble', suffix: 'google_weathernext2_ensemble', name: 'WeatherNext 2 (AI)' }
  ]
};
