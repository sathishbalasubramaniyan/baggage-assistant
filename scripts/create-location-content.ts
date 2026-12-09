/**
 * (Re)create the twilio/location Content template from the current .env driver
 * coordinates, and delete the previously configured one. Prints the new
 * ContentSid to paste into .env as DRIVER_LOCATION_CONTENT_SID.
 *
 * Run this whenever you change DRIVER_LAT/DRIVER_LNG/DRIVER_LABEL, since a
 * Content template bakes in the coordinates at creation time (it is immutable).
 *
 *   npm run twilio:location
 */
import { config } from '../src/config.js';
import { twilioClient } from '../src/twilio.js';

async function main() {
  const client = twilioClient();

  // Delete the old template if one is configured.
  if (config.driverLocationContentSid) {
    try {
      await client.content.v1.contents(config.driverLocationContentSid).remove();
      console.log('Deleted old content template', config.driverLocationContentSid);
    } catch (err) {
      console.log('(could not delete old template — leaving it)', String(err));
    }
  }

  const content = await client.content.v1.contents.create({
    friendlyName: 'sb_airlines_driver_location',
    language: 'en',
    types: {
      'twilio/text': { body: 'Your delivery driver is en route. Live location:' },
      'twilio/location': {
        latitude: config.driver.lat,
        longitude: config.driver.lng,
        label: config.driver.label,
      },
    },
  } as any);

  console.log('\nCreated twilio/location Content template:');
  console.log(`  lat=${config.driver.lat} lng=${config.driver.lng} label="${config.driver.label}"`);
  console.log('\n=== Update this in your .env ===');
  console.log(`DRIVER_LOCATION_CONTENT_SID=${(content as any).sid}`);
}

main().catch((err) => { console.error(err); process.exit(1); });
