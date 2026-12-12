import { bindWebMapPress } from '../web-camera-bridge';
it('bridges actual map clicks to the latest annotation handler and removes the listener', () => {
  const map = { on: jest.fn(), off: jest.fn() };
  const first = jest.fn(),
    next = jest.fn();
  let callback = first;
  const detach = bindWebMapPress(map, () => callback);
  const click = map.on.mock.calls[0][1];
  callback = next;
  click({ lngLat: { lng: -87.69, lat: 41.85 }, point: { x: 125, y: 200 } });
  expect(first).not.toHaveBeenCalled();
  expect(next).toHaveBeenCalledWith({ type: 'Feature', geometry: { type: 'Point', coordinates: [-87.69, 41.85] }, properties: { screenPointX: 125, screenPointY: 200 } });
  click({ lngLat: { lng: NaN, lat: 41.85 }, point: { x: 125, y: 200 } });
  expect(next).toHaveBeenCalledTimes(1);
  detach();
  expect(map.off).toHaveBeenCalledWith('click', click);
});
