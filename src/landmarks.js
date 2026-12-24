// x and y are scene metres (the same map projection as the 3D model). Ring height is worked out from the roof below.
export const LANDMARKS = [
  {
    name: 'Custom House Tower',
    year: '1915',
    x: 971,
    y: 249,
    fact: 'Boston’s tallest building for almost fifty years, until the Prudential passed it in 1964.',
  },
  {
    name: 'Faneuil Hall',
    year: '1742',
    x: 760,
    y: 346,
    fact: 'A gift to the town from merchant Peter Faneuil. Its fiery meetings earned it the name Cradle of Liberty.',
  },
  {
    name: 'Old North Church',
    year: '1723',
    x: 910,
    y: 1051,
    fact: 'Two lanterns in this steeple on 18 April 1775 warned that the British were coming by water.',
  },
  { name: 'City Hall', year: '1968', x: 617, y: 383, fact: 'A concrete giant of Brutalist design that Bostonians have argued about ever since.' },
  {
    name: 'State House',
    year: '1798',
    x: 147,
    y: 148,
    fact: 'Charles Bulfinch’s dome began as wood, was coppered by Paul Revere’s company, then covered in gold.',
  },
  {
    name: 'Boston Common',
    year: '1634',
    x: -9,
    y: -77,
    fact: 'The oldest public park in the United States. Frog Pond turns into an ice rink every winter.',
  },
  {
    name: 'Public Garden',
    year: '1837',
    x: -355,
    y: -320,
    fact: 'America’s first public botanical garden. The Swan Boats have circled the lagoon since 1877.',
  },
  {
    name: 'Trinity Church',
    year: '1877',
    x: -807,
    y: -773,
    fact: 'H. H. Richardson’s masterpiece stands on thousands of wooden piles driven into old marshland.',
  },
  {
    name: '200 Clarendon',
    year: '1976',
    x: -782,
    y: -866,
    fact: 'The former John Hancock Tower. At 790 feet it is the tallest building in New England.',
  },
  { name: 'Prudential Tower', year: '1964', x: -1393, y: -1096, fact: 'Built over an old rail yard, it started the high-rise era in the Back Bay.' },
];
export const START = { x: 2929, y: -534, z: 170, yaw: 2.76 }; // over the harbour, facing downtown, like the film
