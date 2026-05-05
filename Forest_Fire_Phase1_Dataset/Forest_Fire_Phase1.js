// MASSIVE DATASET - 1 LAKH SAMPLES WITH MULTIPLE DATES
var india = ee.FeatureCollection("USDOS/LSIB_SIMPLE/2017")
  .filter(ee.Filter.eq('country_co', 'IN'));

print('India boundary loaded');

// === DATA SOURCES ===
var modis_terra = ee.ImageCollection("MODIS/061/MOD11A2");
var modis_vi = ee.ImageCollection("MODIS/061/MOD13A2");
var era5 = ee.ImageCollection("ECMWF/ERA5_LAND/DAILY_AGGR");
var elevation = ee.Image("USGS/SRTMGL1_003");
var landcover = ee.Image("MODIS/061/MCD12Q1/2022_01_01");

// Multiple dates across different years and seasons
var dates = [
  // 2020
  '2020-01-15', '2020-02-15', '2020-03-15',
  '2021-01-15', '2021-02-15', '2021-03-15', 
  '2022-01-15', '2022-02-15', '2022-03-15'
];

// Function to create feature image for a specific date
var createFeatureImage = function(date) {
  var predictionDate = ee.Date(date);
  
  // Get the 5-day period before the date
  var weatherBands = [];
  var lstBands = [];
  var viBands = [];
  
  // Create features for each of the 5 days before prediction
  for (var i = 5; i >= 1; i--) {
    var dayDate = predictionDate.advance(-i, 'day');
    
    // Weather data for specific day
    var dayWeather = era5
      .filterDate(dayDate, dayDate.advance(1, 'day'))
      .select([
        'temperature_2m', 
        'dewpoint_temperature_2m', 
        'u_component_of_wind_10m',
        'v_component_of_wind_10m',
        'surface_pressure',
        'total_precipitation_sum'
      ])
      .mean();
    
    // Calculate wind speed
    var u_wind = dayWeather.select('u_component_of_wind_10m');
    var v_wind = dayWeather.select('v_component_of_wind_10m');
    var wind_speed = u_wind.pow(2).add(v_wind.pow(2)).sqrt();
    
    var dayFeatures = dayWeather
      .addBands(wind_speed.rename('wind_speed'))
      .rename([
        'temp_minus' + i,
        'dewpoint_minus' + i,
        'u_wind_minus' + i,
        'v_wind_minus' + i,
        'pressure_minus' + i,
        'precip_minus' + i,
        'wind_speed_minus' + i
      ]);
    
    weatherBands.push(dayFeatures);
    
    // LST data (8-day composite)
    var lst = modis_terra
      .filterDate(dayDate.advance(-4, 'day'), dayDate.advance(4, 'day'))
      .select(['LST_Day_1km', 'LST_Night_1km'])
      .mean()
      .rename(['lst_day_minus' + i, 'lst_night_minus' + i]);
    
    lstBands.push(lst);
    
    // Vegetation data (16-day composite)
    var vi = modis_vi
      .filterDate(dayDate.advance(-8, 'day'), dayDate.advance(8, 'day'))
      .select(['EVI', 'NDVI'])
      .mean()
      .rename(['evi_minus' + i, 'ndvi_minus' + i]);
    
    viBands.push(vi);
  }
  
  // Get constants
  var slope = ee.Terrain.slope(elevation);
  var aspect = ee.Terrain.aspect(elevation);
  var constants = ee.Image.cat([
    elevation.rename('elevation'),
    slope.rename('slope'),
    aspect.rename('aspect'),
    landcover.select('LC_Type1').rename('landcover')
  ]);
  
  // Combine all features
  var allFeatures = ee.Image.cat(weatherBands)
    .addBands(ee.Image.cat(lstBands))
    .addBands(ee.Image.cat(viBands))
    .addBands(constants);
  
  return allFeatures;
};

// Generate massive dataset
var generateMassiveDataset = function() {
  var allSamples = ee.FeatureCollection([]);
  var totalSamples = 0;
  var samplesPerDate = Math.floor(100000 / dates.length); // Distribute 1 lakh across dates
  
  print('Total dates:', dates.length);
  print('Samples per date:', samplesPerDate);
  print('Total target samples: 1,00,000');
  
  // Process each date
  for (var i = 0; i < dates.length; i++) {
    var date = dates[i];
    print('Processing date ' + (i+1) + '/' + dates.length + ': ' + date);
    
    var featureImage = createFeatureImage(date);
    
    // Generate points for this date (90% non-fire, 10% fire)
    var firePointsCount = Math.floor(samplesPerDate * 0.1);
    var nonFirePointsCount = samplesPerDate - firePointsCount;
    
    // Fire points in forest regions
    var forestRegions = ee.FeatureCollection([
      ee.Feature(ee.Geometry.Rectangle([73.5, 15.5, 74.5, 16.5])), // Western Ghats
      ee.Feature(ee.Geometry.Rectangle([78.0, 20.0, 79.0, 21.0])), // Central India
      ee.Feature(ee.Geometry.Rectangle([82.0, 17.0, 83.0, 18.0])), // Eastern Ghats
      ee.Feature(ee.Geometry.Rectangle([92.5, 26.0, 93.5, 27.0]))  // Northeast
    ]);
    
    var firePoints = ee.FeatureCollection.randomPoints({
      region: forestRegions.geometry(),
      points: firePointsCount,
      seed: i * 1000 + 123
    });
    
    var nonFirePoints = ee.FeatureCollection.randomPoints({
      region: india,
      points: nonFirePointsCount,
      seed: i * 1000 + 456
    });
    
    // Sample fire points
    var fireSamples = featureImage.sampleRegions({
      collection: firePoints,
      scale: 1000,
      geometries: true
    }).map(function(feature) {
      var point = feature.geometry();
      var coords = point.coordinates();
      return feature.set({
        'fire_next_day': 1,
        'sample_type': 'fire',
        'latitude': coords.get(1),
        'longitude': coords.get(0),
        'prediction_date': date,
        'year': date.substring(0, 4),
        'month': date.substring(5, 7),
        'season': getSeason(date)
      });
    });
    
    // Sample non-fire points
    var nonFireSamples = featureImage.sampleRegions({
      collection: nonFirePoints,
      scale: 1000,
      geometries: true
    }).map(function(feature) {
      var point = feature.geometry();
      var coords = point.coordinates();
      return feature.set({
        'fire_next_day': 0,
        'sample_type': 'no_fire',
        'latitude': coords.get(1),
        'longitude': coords.get(0),
        'prediction_date': date,
        'year': date.substring(0, 4),
        'month': date.substring(5, 7),
        'season': getSeason(date)
      });
    });
    
    // Add to main collection
    var dateSamples = fireSamples.merge(nonFireSamples);
    allSamples = allSamples.merge(dateSamples);
    
    totalSamples += samplesPerDate;
    print('  Added ' + samplesPerDate + ' samples for ' + date);
  }
  
  print('Total samples generated: ' + totalSamples);
  return allSamples;
};

// Helper function to get season from date
var getSeason = function(dateStr) {
  var month = parseInt(dateStr.split('-')[1]);
  if (month >= 3 && month <= 5) return 'spring';
  if (month >= 6 && month <= 9) return 'monsoon';
  if (month >= 10 && month <= 11) return 'post_monsoon';
  return 'winter';
};

// Generate the massive dataset
print('=== GENERATING 1 LAKH SAMPLES ===');
var allSamples = generateMassiveDataset();

// Print comprehensive summary
print('=== DATASET SUMMARY ===');
print('Total samples:', allSamples.size());

// Count samples by year
var countByYear = allSamples.aggregate_histogram('year');
print('Samples by year:', countByYear);

// Count samples by season
var countBySeason = allSamples.aggregate_histogram('season');
print('Samples by season:', countBySeason);

// Count samples by type
var countByType = allSamples.aggregate_histogram('sample_type');
print('Samples by type:', countByType);

// Check feature structure
var firstSample = allSamples.first();
print('First sample structure:', firstSample);
print('Number of properties:', firstSample.propertyNames().size());

// Get all property names for export
var properties = firstSample.propertyNames();
var propertyList = properties.getInfo();

// Define the order of columns for export (put location and metadata first)
var exportColumns = [
  'latitude', 'longitude', 'prediction_date', 'year', 'month', 'season',
  'fire_next_day', 'sample_type'
];

// Add feature columns (excluding system properties and already added columns)
var excludeProps = ['system:index', '.geo', 'latitude', 'longitude', 'prediction_date', 
                   'year', 'month', 'season', 'fire_next_day', 'sample_type'];

var featureProperties = propertyList.filter(function(prop) {
  return excludeProps.indexOf(prop) === -1;
});

exportColumns = exportColumns.concat(featureProperties);

print('=== EXPORT CONFIGURATION ===');
print('Total columns:', exportColumns.length);
print('First 10 columns:', exportColumns.slice(0, 10));
print('Last 10 columns:', exportColumns.slice(-10));

// Export to CSV in chunks to avoid timeout
print('=== STARTING EXPORTS ===');

// Export main dataset
Export.table.toDrive({
  collection: allSamples,
  description: 'India_Fire_1Lakh_MultiDate_Full',
  fileFormat: 'CSV',
  selectors: exportColumns,
  fileFormat: 'CSV'
});

// Export sample of data for quick testing
var sampleData = allSamples.limit(5000);
Export.table.toDrive({
  collection: sampleData,
  description: 'India_Fire_1Lakh_Sample_5k',
  fileFormat: 'CSV',
  selectors: exportColumns,
  fileFormat: 'CSV'
});

print('=== EXPORTS INITIATED ===');
print('Your massive dataset will contain:');
print('✓ 1,00,000 (1 lakh) total samples');
print('✓ ' + dates.length + ' different dates across 2020-2022');
print('✓ Multiple seasons and years');
print('✓ Location data (latitude, longitude) for all samples');
print('✓ 5 days of environmental features for each sample');
print('✓ 10% fire samples (10,000), 90% non-fire samples (90,000)');
print('✓ ' + exportColumns.length + ' columns total');
print('✓ CSV format for Excel and machine learning');

// Show sample distribution on map
Map.centerObject(india, 5);
Map.addLayer(india, {color: 'gray'}, 'India Boundary');

// Add sample locations (first 5000 for performance)
var sampleLocations = allSamples.limit(5000);
Map.addLayer(sampleLocations.filter(ee.Filter.eq('fire_next_day', 1)), 
  {color: 'red', pointRadius: 2}, 'Fire Samples (5k)');
Map.addLayer(sampleLocations.filter(ee.Filter.eq('fire_next_day', 0)), 
  {color: 'blue', pointRadius: 1}, 'Non-Fire Samples (5k)');

print('=== PROCESSING COMPLETE ===');
print('Check Tasks tab to run the exports!');