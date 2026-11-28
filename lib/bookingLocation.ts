export type BookingCoordinates={latitude:number;longitude:number};
export function validBookingCoordinates(value:unknown):value is BookingCoordinates {
  if(!value||typeof value!=='object')return false;
  const {latitude,longitude}=value as BookingCoordinates;
  return typeof latitude==='number'&&typeof longitude==='number'&&Number.isFinite(latitude)&&Number.isFinite(longitude)&&Math.abs(latitude)<=90&&Math.abs(longitude)<=180;
}
export function bookingLocationUrl(point:BookingCoordinates){
  if(!validBookingCoordinates(point))throw new Error('Choose a valid location on the map.');
  return `https://www.google.com/maps/search/?api=1&query=${point.latitude.toFixed(6)},${point.longitude.toFixed(6)}`;
}
