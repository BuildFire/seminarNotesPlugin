// items: the seminar items, one block per operation on them, after the helpers they share.
const call = (operation, parameters) => new Promise((resolve, reject) =>
  contract.invoke(operation, parameters, (error, result) => (error ? reject(error) : resolve(result))));
const reason = (error) => String((error && error.message) || error);
// How a call was refused: its code (ContractOperationInvokeError.CODES) and its reason; fails the spec when the call succeeds.
const refusal = (promise) => promise.then(() => { fail('expected the call to be refused'); return {}; },
  (error) => ({ code: (error && error.code) || 'unknown', reason: reason(error) }));
// What a refusal is expected to be: its code, and a reason naming the text given.
const refused = (code, text) => ({ code, reason: jasmine.stringContaining(text) });
const unique = (label) => `Post ${label} (${contract.host}) ${Date.now()}`;
// One word only this spec wrote, for the word search.
const uniqueWord = (label) => `Post${label}${contract.host}${Date.now()}`;
const MISSING_ID = '000000000000000000000000';
// What the contract's own search finds by that exact title.
const found = async (title) => (await call('searchItems', { title })).items;
// A date as the item form stores it: epoch milliseconds.
const stored = (date) => new Date(date).getTime();

// Calls nothing here answers, made by every item write: the deep link and analytics bookkeeping the manifest does not
// mention only answer, and the events are recorded so the ones the manifest declares can be asserted.
const standIns = () => {
  spyOn(buildfire.deeplink, 'registerDeeplink').and.callFake((options, callback) => callback && callback(null, { data: options }));
  spyOn(buildfire.deeplink, 'unregisterDeeplink').and.callFake((id, callback) => callback && callback(null));
  spyOn(buildfire.analytics, 'registerEvent');
  spyOn(buildfire.analytics, 'unregisterEvent');
  spyOn(buildfire.services.contract.events, 'send').and.callFake((name, data, callback) => callback && callback(null, []));
};
const sent = (name) => buildfire.services.contract.events.send.calls.allArgs()
  .filter(([eventName]) => eventName === name).map(([, data]) => data);
const resetSent = () => buildfire.services.contract.events.send.calls.reset();

// Only the control panel adds items, and its run comes first: it makes these once, and the app's run finds them.
const forTheApp = 'Post item for the app';
const appWord = 'Postappword';
let madeItem;
const itemForTheApp = () => {
  madeItem = madeItem || (contract.host === 'control'
    ? call('createItem', { title: forTheApp, summary: `${appWord} summary` })
    : call('getItem', { title: forTheApp }));
  return madeItem;
};
const sharedForTheApp = 'Post shared item for the app';
let madeShared;
const sharedItemsForTheApp = () => {
  madeShared = madeShared || (contract.host === 'control'
    ? call('createItem', { title: sharedForTheApp }).then(() => call('createItem', { title: sharedForTheApp }))
    : Promise.resolve());
  return madeShared;
};
// More items than one page holds, all with this word in their summary.
const pageWord = 'Postpageword';
let madePages;
const pagesForTheApp = () => {
  madePages = madePages || (contract.host === 'control'
    ? call('createItemsAdvanced', { items: Array.from({ length: 50 }, (value, index) => ({ title: `Post page item ${index}`, summary: pageWord })) })
      .then(() => call('createItem', { title: 'Post page item 50', summary: pageWord }))
    : Promise.resolve());
  return madePages;
};

// The manual order is the only one items can be moved in.
const sortManually = () => call('updateHomeContent', { sortBy: 'Manually' });

contract.describe('searchItems', () => {
  beforeEach(standIns);

  it('finds an item by its exact title, with its details', async () => {
    const { id } = await itemForTheApp();
    const result = await call('searchItems', { title: forTheApp });
    expect(result).toEqual(jasmine.objectContaining({ total: 1, page: 0, hasMore: false }));
    expect(result.items).toEqual([jasmine.objectContaining({
      id, title: forTheApp, summary: `${appWord} summary`, isReleased: true, carouselImages: [], links: [],
      dateCreated: jasmine.any(Number), rank: jasmine.any(Number)
    })]);
  });

  it('finds items by a word in their summary', async () => {
    const { id } = await itemForTheApp();
    expect((await call('searchItems', { searchText: appWord })).items).toEqual([jasmine.objectContaining({ id, title: forTheApp })]);
  });

  it('finds nothing for a title no item has', async () => {
    expect(await call('searchItems', { title: unique('no such item') })).toEqual(jasmine.objectContaining({ items: [], total: 0, hasMore: false }));
  });

  it('shows 50 items a page, and tells there are more', async () => {
    await pagesForTheApp();
    const first = await call('searchItems', { searchText: pageWord, sortBy: 'Item title A-Z' });
    expect(first.items.length).toBe(50);
    expect(first).toEqual(jasmine.objectContaining({ total: 51, page: 0, hasMore: true }));
    const second = await call('searchItems', { searchText: pageWord, sortBy: 'Item title A-Z', page: 1 });
    expect(second.items.length).toBe(1);
    expect(second).toEqual(jasmine.objectContaining({ total: 51, page: 1, hasMore: false }));
  }, 600000);

  it('sorts by the order given', async () => {
    await pagesForTheApp();
    const titles = (await call('searchItems', { searchText: pageWord, sortBy: 'Item title Z-A' })).items.map((item) => item.title);
    expect(titles).toEqual(titles.slice().sort().reverse());
  }, 600000);

  it('changes nothing', async () => {
    await itemForTheApp();
    expect(await call('searchItems', { title: forTheApp })).toEqual(await call('searchItems', { title: forTheApp }));
  });

  describe('refuses', () => {
    it('an order it does not offer', async () => {
      expect(await refusal(call('searchItems', { sortBy: 'Random' }))).toEqual(refused('validation', 'sortBy'));
    });

    it('a page below 0', async () => {
      expect(await refusal(call('searchItems', { page: -1 }))).toEqual(refused('validation', 'page'));
    });

    it('a page that is not a number', async () => {
      expect(await refusal(call('searchItems', { page: 'two' }))).toEqual(refused('validation', 'page'));
    });

    it('an empty title', async () => {
      expect(await refusal(call('searchItems', { title: '' }))).toEqual(refused('validation', 'title'));
    });

    it('a word search that is not text', async () => {
      expect(await refusal(call('searchItems', { searchText: 5 }))).toEqual(refused('validation', 'searchText'));
    });
  });

  describe("the previous contract's data", () => {
    it('still finds the item the previous pre specs made for the app, by its title and by a word', async () => {
      const title = 'Pre item for the app';
      expect((await call('searchItems', { title })).items).toEqual([jasmine.objectContaining({ title, summary: 'Preappword summary' })]);
      expect((await call('searchItems', { title, searchText: 'Preappword', sortBy: 'Item title A-Z' })).items)
        .toEqual([jasmine.objectContaining({ title })]);
    });

    it('still finds the item the previous pre specs added with every detail', async () => {
      expect((await call('searchItems', { title: 'Pre full item (control)' })).items).toEqual([jasmine.objectContaining({
        title: 'Pre full item (control)', summary: 'Pre summary', listImage: 'https://example.com/pre-list.png'
      })]);
    });
  });
});

contract.describe('getItem', () => {
  beforeEach(standIns);

  it('finds an item by its exact title', async () => {
    const { id } = await itemForTheApp();
    expect(await call('getItem', { title: forTheApp })).toEqual(jasmine.objectContaining({
      id, title: forTheApp, summary: `${appWord} summary`, description: '', publishDate: '', releaseDate: '', isReleased: true,
      listImage: '', carouselImages: [], links: [], itemListBgImage: '', deepLinkUrl: jasmine.any(String),
      dateCreated: jasmine.any(Number), rank: jasmine.any(Number)
    }));
  });

  describe('refuses', () => {
    it('a title no item has, naming it', async () => {
      const title = unique('missing');
      expect(await refusal(call('getItem', { title }))).toEqual(refused('notFound', title));
    });

    it('a title two items share, saying how many', async () => {
      await sharedItemsForTheApp();
      const { code, reason: why } = await refusal(call('getItem', { title: sharedForTheApp }));
      expect(code).toBe('conflict');
      expect(why.replace(sharedForTheApp, '')).toContain('2');
    });

    it('without a title', async () => {
      expect(await refusal(call('getItem', {}))).toEqual(refused('validation', 'title'));
    });

    it('an empty title', async () => {
      expect(await refusal(call('getItem', { title: '' }))).toEqual(refused('validation', 'title'));
    });

    it('a title set to null', async () => {
      expect(await refusal(call('getItem', { title: null }))).toEqual(refused('validation', 'title'));
    });

    it('a title that is not text', async () => {
      expect(await refusal(call('getItem', { title: 5 }))).toEqual(refused('validation', 'title'));
    });
  });

  describe("the previous contract's data", () => {
    it('still shows every detail of the item the previous pre specs added', async () => {
      expect(await call('getItem', { title: 'Pre full item (control)' })).toEqual(jasmine.objectContaining({
        id: jasmine.any(String),
        title: 'Pre full item (control)',
        summary: 'Pre summary',
        description: '<p>Pre notes</p>',
        publishDate: stored('2026-01-15'),
        releaseDate: stored('2026-02-01'),
        isReleased: true,
        listImage: 'https://example.com/pre-list.png',
        carouselImages: [{ title: 'Pre slide', action: 'linkToWeb', url: 'https://example.com', iconUrl: 'https://example.com/pre-slide.png' }],
        links: [{ title: 'Pre website', action: 'linkToWeb', url: 'https://example.com' }],
        itemListBgImage: 'https://example.com/pre-background.png'
      }));
    });
  });
});

contract.describe('getItemAdvanced', () => {
  beforeEach(standIns);

  it('finds an item by its id', async () => {
    const { id } = await itemForTheApp();
    expect(await call('getItemAdvanced', { itemId: id })).toEqual(jasmine.objectContaining({
      id, title: forTheApp, summary: `${appWord} summary`, isReleased: true, rank: jasmine.any(Number)
    }));
  });

  describe('refuses', () => {
    it('an id no item has', async () => {
      expect(await refusal(call('getItemAdvanced', { itemId: MISSING_ID }))).toEqual(refused('notFound', MISSING_ID));
    });

    it('without an id', async () => {
      expect(await refusal(call('getItemAdvanced', {}))).toEqual(refused('validation', 'itemId'));
    });

    it('an empty id', async () => {
      expect(await refusal(call('getItemAdvanced', { itemId: '' }))).toEqual(refused('validation', 'itemId'));
    });

    it('an id set to null', async () => {
      expect(await refusal(call('getItemAdvanced', { itemId: null }))).toEqual(refused('validation', 'itemId'));
    });
  });

  describe("the previous contract's data", () => {
    it('shows the item the previous pre specs changed, by its id', async () => {
      const title = 'Pre item changed fully (control)';
      const { id } = await call('getItem', { title });
      expect(await call('getItemAdvanced', { itemId: id })).toEqual(jasmine.objectContaining({
        id,
        title,
        summary: null,
        description: '<p>Pre new notes</p>',
        publishDate: stored('2026-03-01'),
        releaseDate: '',
        isReleased: true,
        listImage: 'https://example.com/pre-new-list.png',
        carouselImages: [],
        links: [{ title: 'Pre new website', action: 'linkToWeb', url: 'https://example.com/new' }],
        itemListBgImage: ''
      }));
    });
  });
});

// controlBackground only: this block runs in the control frame, where the datastore is writable.
contract.describe('createItem', () => {
  beforeEach(standIns);

  it('adds an item from its title, returns it and announces it', async () => {
    const title = unique('item');
    const created = await call('createItem', { title });
    expect(created).toEqual(jasmine.objectContaining({
      id: jasmine.any(String), title, summary: '', description: '', listImage: '', carouselImages: [], links: [],
      itemListBgImage: '', isReleased: true, deepLinkUrl: jasmine.any(String), dateCreated: jasmine.any(Number), rank: jasmine.any(Number)
    }));
    expect(await found(title)).toEqual([jasmine.objectContaining({ id: created.id, title })]);
    expect(sent('itemCreated')).toEqual([jasmine.objectContaining({ itemId: created.id, title, createdAt: jasmine.any(String) })]);
  });

  it('keeps every detail it is given, with images as single URLs', async () => {
    const title = unique('full item');
    const carouselImages = [{ title: 'Slide', action: 'linkToWeb', url: 'https://example.com', iconUrl: 'https://example.com/slide.png' }];
    const links = [{ title: 'Visit website', action: 'linkToWeb', url: 'https://example.com' }];
    const created = await call('createItem', {
      title,
      summary: 'A short summary',
      description: '<p>Notes for the seminar</p>',
      publishDate: '2026-09-01',
      releaseDate: '2999-01-01',
      listImage: ['https://example.com/list.png'],
      carouselImages,
      links,
      backgroundImage: ['https://example.com/background.png']
    });
    const expected = {
      title,
      summary: 'A short summary',
      description: '<p>Notes for the seminar</p>',
      publishDate: stored('2026-09-01'),
      releaseDate: stored('2999-01-01'),
      isReleased: false,
      listImage: 'https://example.com/list.png',
      carouselImages,
      links,
      itemListBgImage: 'https://example.com/background.png'
    };
    expect(created).toEqual(jasmine.objectContaining(expected));
    expect(await call('getItem', { title })).toEqual(jasmine.objectContaining(expected));
    expect(sent('itemCreated')).toEqual([jasmine.objectContaining({
      itemId: created.id, title, summary: 'A short summary', listImage: 'https://example.com/list.png',
      publishDate: new Date('2026-09-01').toISOString(), releaseDate: new Date('2999-01-01').toISOString()
    })]);
  });

  it('takes an image and a link given on their own, not in a list', async () => {
    const title = unique('single values');
    const link = { title: 'Call us', action: 'callNumber', phoneNumber: '+15550100' };
    const created = await call('createItem', { title, listImage: 'https://example.com/single.png', backgroundImage: 'https://example.com/single-bg.png', links: link });
    expect(created).toEqual(jasmine.objectContaining({
      listImage: 'https://example.com/single.png', itemListBgImage: 'https://example.com/single-bg.png', links: [link]
    }));
    expect(await call('getItem', { title })).toEqual(jasmine.objectContaining({ listImage: 'https://example.com/single.png', links: [link] }));
  });

  it('adds the item at the end of the list', async () => {
    const first = await call('createItem', { title: unique('first') });
    const second = await call('createItem', { title: unique('second') });
    expect(second.rank).toBeGreaterThan(first.rank);
  });

  describe('refuses, stores nothing and announces nothing', () => {
    const refusedWith = async (parameters, named) => {
      resetSent();
      expect(await refusal(call('createItem', parameters))).toEqual(refused('validation', named));
      expect(sent('itemCreated')).toEqual([]);
      if (typeof parameters.title === 'string' && parameters.title) expect(await found(parameters.title)).toEqual([]);
    };

    it('without a title', () => refusedWith({ summary: 'No title' }, 'title'));
    it('with an empty title', () => refusedWith({ title: '' }, 'title'));
    it('with a title set to null', () => refusedWith({ title: null }, 'title'));
    it('with a title that is not text', () => refusedWith({ title: 5 }, 'title'));
    it('with two list images', () => refusedWith({ title: unique('two images'), listImage: ['https://example.com/a.png', 'https://example.com/b.png'] }, 'listImage'));
    it('with two background images', () => refusedWith({ title: unique('two backgrounds'), backgroundImage: ['https://example.com/a.png', 'https://example.com/b.png'] }, 'backgroundImage'));
    it('with a list image that is not an image', () => refusedWith({ title: unique('bad image'), listImage: [5] }, 'listImage'));
    it('with a publication date that is not a date', () => refusedWith({ title: unique('bad date'), publishDate: 'tomorrow' }, 'publishDate'));
    it('with a release date that is not a date', () => refusedWith({ title: unique('bad release'), releaseDate: '01/02/2026' }, 'releaseDate'));
    it('with a link without a title', () => refusedWith({ title: unique('bad link'), links: [{ action: 'linkToWeb', url: 'https://example.com' }] }, 'links'));
    it('with slider pictures that are not action items', () => refusedWith({ title: unique('bad slider'), carouselImages: 'https://example.com/a.png' }, 'carouselImages'));
    it('with a slider picture without its image', () => refusedWith({ title: unique('no picture'), carouselImages: [{ title: 'Slide', action: 'linkToWeb' }] }, 'carouselImages'));
    it('with a summary that is not text', () => refusedWith({ title: unique('bad summary'), summary: 5 }, 'summary'));
    it('with a description that is not text', () => refusedWith({ title: unique('bad description'), description: 5 }, 'description'));
  });
});

contract.describe('createItemsAdvanced', () => {
  beforeEach(standIns);

  it('adds every item, reports each and announces each', async () => {
    const titles = [unique('batch one'), unique('batch two')];
    const result = await call('createItemsAdvanced', { items: [{ title: titles[0] }, { title: titles[1], summary: 'Second', listImage: ['https://example.com/batch.png'] }] });
    expect(result).toEqual(jasmine.objectContaining({
      items: [jasmine.objectContaining({ index: 0, id: jasmine.any(String) }), jasmine.objectContaining({ index: 1, id: jasmine.any(String) })],
      succeeded: 2,
      failed: 0
    }));
    expect(await found(titles[0])).toEqual([jasmine.objectContaining({ id: result.items[0].id, title: titles[0] })]);
    expect(await found(titles[1])).toEqual([jasmine.objectContaining({ title: titles[1], summary: 'Second', listImage: 'https://example.com/batch.png' })]);
    expect(sent('itemCreated').map((data) => data.title)).toEqual(titles);
  });

  describe('refuses the whole list, and adds none of it', () => {
    it('when one entry is invalid', async () => {
      const valid = unique('valid entry');
      resetSent();
      expect(await refusal(call('createItemsAdvanced', { items: [{ title: valid }, { title: '' }] }))).toEqual(refused('validation', 'title'));
      expect(await found(valid)).toEqual([]);
      expect(sent('itemCreated')).toEqual([]);
    });

    it('when it is empty', async () => {
      expect(await refusal(call('createItemsAdvanced', { items: [] }))).toEqual(refused('validation', 'items'));
    });

    it('when it is left out', async () => {
      expect(await refusal(call('createItemsAdvanced', {}))).toEqual(refused('validation', 'items'));
    });

    it('when it holds more than 50 entries', async () => {
      const items = Array.from({ length: 51 }, (value, index) => ({ title: unique(`entry ${index}`) }));
      expect(await refusal(call('createItemsAdvanced', { items }))).toEqual(refused('validation', 'items'));
      expect(await found(items[0].title)).toEqual([]);
    });
  });
});

contract.describe('updateItem', () => {
  beforeEach(standIns);
  const create = async (label, extra) => {
    const title = unique(label);
    await call('createItem', Object.assign({ title, summary: 'Original summary', listImage: ['https://example.com/list.png'] }, extra || {}));
    resetSent();
    return title;
  };

  it('changes only the details it is given, returns the item and announces it', async () => {
    const title = await create('update');
    const updated = await call('updateItem', { title, newDescription: '<p>Changed</p>', newPublishDate: '2026-10-01' });
    const expected = { title, summary: 'Original summary', listImage: 'https://example.com/list.png', description: '<p>Changed</p>', publishDate: stored('2026-10-01') };
    expect(updated).toEqual(jasmine.objectContaining(expected));
    expect(await call('getItem', { title })).toEqual(jasmine.objectContaining(expected));
    expect(sent('itemUpdated')).toEqual([jasmine.objectContaining({
      itemId: updated.id, title, summary: 'Original summary', publishDate: new Date('2026-10-01').toISOString()
    })]);
  });

  it('changes every detail at once', async () => {
    const title = await create('every detail');
    const newCarouselImages = [{ title: 'New slide', action: 'linkToWeb', url: 'https://example.com/slide', iconUrl: 'https://example.com/new-slide.png' }];
    const newLinks = [{ title: 'New site', action: 'linkToWeb', url: 'https://example.com/site' }];
    const newTitle = `${title} changed`;
    await call('updateItem', {
      title,
      newTitle,
      newSummary: 'New summary',
      newDescription: '<p>New notes</p>',
      newPublishDate: '2026-04-01',
      newReleaseDate: '2026-04-02',
      newListImage: ['https://example.com/new-list.png'],
      newCarouselImages,
      newLinks,
      newBackgroundImage: ['https://example.com/new-background.png']
    });
    expect(await call('getItem', { title: newTitle })).toEqual(jasmine.objectContaining({
      title: newTitle,
      summary: 'New summary',
      description: '<p>New notes</p>',
      publishDate: stored('2026-04-01'),
      releaseDate: stored('2026-04-02'),
      listImage: 'https://example.com/new-list.png',
      carouselImages: newCarouselImages,
      links: newLinks,
      itemListBgImage: 'https://example.com/new-background.png'
    }));
  });

  it('renames the item', async () => {
    const title = await create('rename');
    await call('updateItem', { title, newTitle: `${title} renamed` });
    expect(await found(title)).toEqual([]);
    expect(await found(`${title} renamed`)).toEqual([jasmine.objectContaining({ summary: 'Original summary' })]);
  });

  it('clears the summary with null, and with an empty text', async () => {
    const title = await create('clear summary');
    await call('updateItem', { title, newSummary: null });
    expect((await call('getItem', { title })).summary).toBeNull();
    await call('updateItem', { title, newSummary: 'Again' });
    await call('updateItem', { title, newSummary: '' });
    expect((await call('getItem', { title })).summary).toBe('');
  });

  it('removes the list image with an empty list, and with null', async () => {
    const title = await create('clear image');
    expect((await call('updateItem', { title, newListImage: [] })).listImage).toBe('');
    await call('updateItem', { title, newListImage: ['https://example.com/other.png'] });
    expect((await call('getItem', { title })).listImage).toBe('https://example.com/other.png');
    await call('updateItem', { title, newListImage: null });
    expect((await call('getItem', { title })).listImage).toBe('');
  });

  it('takes a new list image given on its own, not in a list', async () => {
    const title = await create('single image');
    await call('updateItem', { title, newListImage: 'https://example.com/single.png' });
    expect((await call('getItem', { title })).listImage).toBe('https://example.com/single.png');
  });

  it('removes the release date, so the item shows', async () => {
    const title = await create('clear release', { releaseDate: '2999-01-01' });
    expect((await call('getItem', { title })).isReleased).toBe(false);
    await call('updateItem', { title, newReleaseDate: null });
    expect(await call('getItem', { title })).toEqual(jasmine.objectContaining({ releaseDate: '', isReleased: true }));
  });

  it('replaces the links with the ones given', async () => {
    const title = await create('links', { links: [{ title: 'Old', action: 'linkToWeb', url: 'https://example.com/old' }] });
    const links = [{ title: 'New', action: 'linkToWeb', url: 'https://example.com/new' }];
    await call('updateItem', { title, newLinks: links });
    expect((await call('getItem', { title })).links).toEqual(links);
    await call('updateItem', { title, newLinks: [] });
    expect((await call('getItem', { title })).links).toEqual([]);
  });

  describe('refuses, changes nothing and announces nothing', () => {
    it('a title no item has, naming it', async () => {
      const title = unique('missing');
      resetSent();
      expect(await refusal(call('updateItem', { title, newSummary: 'x' }))).toEqual(refused('notFound', title));
      expect(sent('itemUpdated')).toEqual([]);
    });

    it('a title two items share, saying how many', async () => {
      const title = unique('shared');
      await call('createItem', { title });
      await call('createItem', { title });
      resetSent();
      const { code, reason: why } = await refusal(call('updateItem', { title, newSummary: 'x' }));
      expect(code).toBe('conflict');
      expect(why.replace(title, '')).toContain('2');
      expect((await found(title)).map((item) => item.summary)).toEqual(['', '']);
      expect(sent('itemUpdated')).toEqual([]);
    });

    it('removing the title', async () => {
      const title = await create('keep title');
      expect(await refusal(call('updateItem', { title, newTitle: null }))).toEqual(refused('validation', 'newTitle'));
      expect(await refusal(call('updateItem', { title, newTitle: '' }))).toEqual(refused('validation', 'newTitle'));
      expect(await found(title)).toEqual([jasmine.objectContaining({ title })]);
      expect(sent('itemUpdated')).toEqual([]);
    });

    it('a call that changes nothing', async () => {
      const title = await create('nothing');
      expect((await refusal(call('updateItem', { title }))).code).toBe('validation');
      expect(sent('itemUpdated')).toEqual([]);
    });

    it('two list images', async () => {
      const title = await create('two images');
      expect(await refusal(call('updateItem', { title, newListImage: ['https://example.com/a.png', 'https://example.com/b.png'] })))
        .toEqual(refused('validation', 'newListImage'));
      expect((await call('getItem', { title })).listImage).toBe('https://example.com/list.png');
    });

    it('a publication date that is not a date', async () => {
      const title = await create('bad date');
      expect(await refusal(call('updateItem', { title, newPublishDate: 'soon' }))).toEqual(refused('validation', 'newPublishDate'));
      expect((await call('getItem', { title })).publishDate).toBe('');
    });

    it('a summary that is not text', async () => {
      const title = await create('bad summary');
      expect(await refusal(call('updateItem', { title, newSummary: 5 }))).toEqual(refused('validation', 'newSummary'));
      expect((await call('getItem', { title })).summary).toBe('Original summary');
    });

    it('without a title', async () => {
      expect(await refusal(call('updateItem', { newSummary: 'x' }))).toEqual(refused('validation', 'title'));
    });

    it('an empty title', async () => {
      expect(await refusal(call('updateItem', { title: '', newSummary: 'x' }))).toEqual(refused('validation', 'title'));
    });

    it('a title set to null', async () => {
      expect(await refusal(call('updateItem', { title: null, newSummary: 'x' }))).toEqual(refused('validation', 'title'));
    });
  });

  describe("the previous contract's data", () => {
    it('changes the item the previous pre specs changed, keeping the rest', async () => {
      const title = 'Pre item to update (control)';
      expect((await call('getItem', { title })).summary).toBe('Updated before the next contract');
      await call('updateItem', { title, newDescription: '<p>Changed by the new contract</p>' });
      expect(await call('getItem', { title })).toEqual(jasmine.objectContaining({
        title, summary: 'Updated before the next contract', description: '<p>Changed by the new contract</p>'
      }));
    });
  });
});

contract.describe('updateItemAdvanced', () => {
  beforeEach(standIns);

  it('changes the item with that id, only what it is given, and announces it', async () => {
    const title = unique('update by id');
    const { id } = await call('createItem', { title, summary: 'Kept' });
    resetSent();
    expect(await call('updateItemAdvanced', { itemId: id, newDescription: '<p>By id</p>' }))
      .toEqual(jasmine.objectContaining({ id, title, summary: 'Kept', description: '<p>By id</p>' }));
    expect(await call('getItemAdvanced', { itemId: id })).toEqual(jasmine.objectContaining({ summary: 'Kept', description: '<p>By id</p>' }));
    expect(sent('itemUpdated')).toEqual([jasmine.objectContaining({ itemId: id, title })]);
  });

  it('clears the summary with null', async () => {
    const { id } = await call('createItem', { title: unique('clear by id'), summary: 'Gone' });
    await call('updateItemAdvanced', { itemId: id, newSummary: null });
    expect((await call('getItemAdvanced', { itemId: id })).summary).toBeNull();
  });

  describe('refuses, and changes nothing', () => {
    it('an id no item has', async () => {
      resetSent();
      expect(await refusal(call('updateItemAdvanced', { itemId: MISSING_ID, newSummary: 'x' }))).toEqual(refused('notFound', MISSING_ID));
      expect(sent('itemUpdated')).toEqual([]);
    });

    it('without an id', async () => {
      expect(await refusal(call('updateItemAdvanced', { newSummary: 'x' }))).toEqual(refused('validation', 'itemId'));
    });

    it('an empty id', async () => {
      expect(await refusal(call('updateItemAdvanced', { itemId: '', newSummary: 'x' }))).toEqual(refused('validation', 'itemId'));
    });

    it('a call that changes nothing', async () => {
      const { id } = await call('createItem', { title: unique('nothing by id') });
      expect((await refusal(call('updateItemAdvanced', { itemId: id }))).code).toBe('validation');
    });

    it('removing the title', async () => {
      const title = unique('keep title by id');
      const { id } = await call('createItem', { title });
      expect(await refusal(call('updateItemAdvanced', { itemId: id, newTitle: null }))).toEqual(refused('validation', 'newTitle'));
      expect((await call('getItemAdvanced', { itemId: id })).title).toBe(title);
    });
  });

  describe("the previous contract's data", () => {
    it('changes the item the previous pre specs changed by its id', async () => {
      const title = 'Pre item to update by id (control)';
      const { id, description } = await call('getItem', { title });
      expect(description).toBe('<p>Pre by id</p>');
      await call('updateItemAdvanced', { itemId: id, newSummary: 'Changed by id by the new contract' });
      expect(await call('getItemAdvanced', { itemId: id })).toEqual(jasmine.objectContaining({
        title, description: '<p>Pre by id</p>', summary: 'Changed by id by the new contract'
      }));
    });
  });
});

contract.describe('updateItemsAdvanced', () => {
  beforeEach(standIns);

  it('changes every item it is given, reports each and announces each', async () => {
    const one = await call('createItem', { title: unique('batch update one') });
    const two = await call('createItem', { title: unique('batch update two') });
    resetSent();
    const result = await call('updateItemsAdvanced', { items: [{ itemId: one.id, newSummary: 'First' }, { itemId: two.id, newSummary: 'Second' }] });
    expect(result).toEqual(jasmine.objectContaining({
      items: [jasmine.objectContaining({ index: 0, id: one.id }), jasmine.objectContaining({ index: 1, id: two.id })],
      succeeded: 2,
      failed: 0
    }));
    expect((await call('getItemAdvanced', { itemId: one.id })).summary).toBe('First');
    expect((await call('getItemAdvanced', { itemId: two.id })).summary).toBe('Second');
    expect(sent('itemUpdated').map((data) => data.itemId)).toEqual([one.id, two.id]);
  });

  describe('refuses the whole list, and changes none of it', () => {
    it('when one id matches no item', async () => {
      const item = await call('createItem', { title: unique('batch kept') });
      expect(await refusal(call('updateItemsAdvanced', { items: [{ itemId: item.id, newSummary: 'x' }, { itemId: MISSING_ID, newSummary: 'x' }] })))
        .toEqual(refused('notFound', MISSING_ID));
      expect((await call('getItemAdvanced', { itemId: item.id })).summary).toBe('');
    });

    it('when the same item is listed twice', async () => {
      const item = await call('createItem', { title: unique('batch twice') });
      expect((await refusal(call('updateItemsAdvanced', { items: [{ itemId: item.id, newSummary: 'a' }, { itemId: item.id, newSummary: 'b' }] }))).code)
        .toBe('validation');
      expect((await call('getItemAdvanced', { itemId: item.id })).summary).toBe('');
    });

    it('when one entry is invalid', async () => {
      const item = await call('createItem', { title: unique('batch invalid') });
      expect(await refusal(call('updateItemsAdvanced', { items: [{ itemId: item.id, newSummary: 'x' }, { itemId: item.id }] })))
        .toEqual(refused('validation', 'entry 1'));
      expect((await call('getItemAdvanced', { itemId: item.id })).summary).toBe('');
    });

    it('when an entry has no id', async () => {
      expect(await refusal(call('updateItemsAdvanced', { items: [{ newSummary: 'x' }] }))).toEqual(refused('validation', 'itemId'));
    });

    it('when it is empty', async () => {
      expect(await refusal(call('updateItemsAdvanced', { items: [] }))).toEqual(refused('validation', 'items'));
    });

    it('when it holds more than 50 entries', async () => {
      const items = Array.from({ length: 51 }, () => ({ itemId: MISSING_ID, newSummary: 'x' }));
      expect(await refusal(call('updateItemsAdvanced', { items }))).toEqual(refused('validation', 'items'));
    });
  });

  describe("the previous contract's data", () => {
    it('changes the items the previous pre specs changed together', async () => {
      const one = await call('getItem', { title: 'Pre batch update one (control)' });
      const two = await call('getItem', { title: 'Pre batch update two (control)' });
      expect([one.summary, two.summary]).toEqual(['Pre first', 'Pre second']);
      await call('updateItemsAdvanced', { items: [{ itemId: one.id, newSummary: 'Post first' }, { itemId: two.id, newSummary: 'Post second' }] });
      expect((await call('getItemAdvanced', { itemId: one.id })).summary).toBe('Post first');
      expect((await call('getItemAdvanced', { itemId: two.id })).summary).toBe('Post second');
    });
  });
});

contract.describe('updateItemOrder', () => {
  beforeEach(standIns);

  it('moves the item to the top of the manual order', async () => {
    await sortManually();
    const title = unique('move');
    await call('createItem', { title });
    const result = await call('updateItemOrder', { title, position: 1 });
    expect(result.items[0]).toEqual(jasmine.objectContaining({ id: jasmine.any(String), title, rank: 0 }));
    expect((await call('searchItems', { sortBy: 'Manually' })).items[0].title).toBe(title);
  }, 300000);

  it('moves the item to the second place', async () => {
    await sortManually();
    const title = unique('second place');
    await call('createItem', { title });
    const result = await call('updateItemOrder', { title, position: 2 });
    expect(result.items[1]).toEqual(jasmine.objectContaining({ title, rank: 1 }));
    expect((await call('getItem', { title })).rank).toBe(1);
  }, 300000);

  describe('refuses, and moves nothing', () => {
    it('while the items are sorted another way', async () => {
      const title = unique('sorted');
      await call('createItem', { title });
      await call('updateHomeContent', { sortBy: 'Newest entry first' });
      const rank = (await call('getItem', { title })).rank;
      expect(await refusal(call('updateItemOrder', { title, position: 1 }))).toEqual(refused('conflict', 'manual'));
      expect((await call('getItem', { title })).rank).toBe(rank);
      await sortManually();
    }, 300000);

    it('a position below 1', async () => {
      const title = unique('position zero');
      await call('createItem', { title });
      expect(await refusal(call('updateItemOrder', { title, position: 0 }))).toEqual(refused('validation', 'position'));
    });

    it('a position that is not a whole number', async () => {
      const title = unique('position half');
      await call('createItem', { title });
      expect(await refusal(call('updateItemOrder', { title, position: 1.5 }))).toEqual(refused('validation', 'position'));
    });

    it('without a position', async () => {
      const title = unique('no position');
      await call('createItem', { title });
      expect(await refusal(call('updateItemOrder', { title }))).toEqual(refused('validation', 'position'));
    });

    it('a position past the last item', async () => {
      await sortManually();
      const title = unique('too far');
      await call('createItem', { title });
      const rank = (await call('getItem', { title })).rank;
      expect(await refusal(call('updateItemOrder', { title, position: 1000000 }))).toEqual(refused('validation', 'position'));
      expect((await call('getItem', { title })).rank).toBe(rank);
    }, 300000);

    it('a title no item has, naming it', async () => {
      const title = unique('missing');
      expect(await refusal(call('updateItemOrder', { title, position: 1 }))).toEqual(refused('notFound', title));
    });

    it('a title two items share, saying how many', async () => {
      const title = unique('shared order');
      await call('createItem', { title });
      await call('createItem', { title });
      const { code, reason: why } = await refusal(call('updateItemOrder', { title, position: 1 }));
      expect(code).toBe('conflict');
      expect(why.replace(title, '')).toContain('2');
    });

    it('without a title', async () => {
      expect(await refusal(call('updateItemOrder', { position: 1 }))).toEqual(refused('validation', 'title'));
    });
  });

  describe("the previous contract's data", () => {
    it('moves the item the previous pre specs moved', async () => {
      await sortManually();
      const title = 'Pre item to move (control)';
      const result = await call('updateItemOrder', { title, position: 2 });
      expect(result.items[1]).toEqual(jasmine.objectContaining({ title, rank: 1 }));
      expect((await call('getItem', { title })).rank).toBe(1);
    }, 300000);
  });
});

contract.describe('updateItemOrderAdvanced', () => {
  beforeEach(standIns);

  it('moves the item with that id to the top of the manual order', async () => {
    await sortManually();
    const title = unique('move by id');
    const { id } = await call('createItem', { title });
    const result = await call('updateItemOrderAdvanced', { itemId: id, position: 1 });
    expect(result.items[0]).toEqual(jasmine.objectContaining({ id, title, rank: 0 }));
    expect((await call('getItemAdvanced', { itemId: id })).rank).toBe(0);
  }, 300000);

  describe('refuses', () => {
    it('an id no item has', async () => {
      expect(await refusal(call('updateItemOrderAdvanced', { itemId: MISSING_ID, position: 1 }))).toEqual(refused('notFound', MISSING_ID));
    });

    it('without an id', async () => {
      expect(await refusal(call('updateItemOrderAdvanced', { position: 1 }))).toEqual(refused('validation', 'itemId'));
    });

    it('a position below 1', async () => {
      const { id } = await call('createItem', { title: unique('position zero by id') });
      expect(await refusal(call('updateItemOrderAdvanced', { itemId: id, position: 0 }))).toEqual(refused('validation', 'position'));
    });
  });

  describe("the previous contract's data", () => {
    it('moves the item the previous pre specs moved by its id', async () => {
      await sortManually();
      const { id } = await call('getItem', { title: 'Pre item to move by id (control)' });
      const result = await call('updateItemOrderAdvanced', { itemId: id, position: 1 });
      expect(result.items[0]).toEqual(jasmine.objectContaining({ id, rank: 0 }));
    }, 300000);
  });
});

contract.describe('deleteItem', () => {
  beforeEach(standIns);

  it('removes the item with that title, and announces it', async () => {
    const title = unique('delete');
    const { id } = await call('createItem', { title });
    resetSent();
    expect(await call('deleteItem', { title })).toEqual(jasmine.objectContaining({ id, title, status: jasmine.any(String) }));
    expect(await found(title)).toEqual([]);
    expect(sent('itemDeleted')).toEqual([jasmine.objectContaining({ itemId: id, title })]);
  });

  it('leaves every other item alone', async () => {
    const kept = unique('kept');
    await call('createItem', { title: kept });
    const deleted = unique('deleted');
    await call('createItem', { title: deleted });
    await call('deleteItem', { title: deleted });
    expect(await found(kept)).toEqual([jasmine.objectContaining({ title: kept })]);
  });

  describe('refuses, deletes nothing and announces nothing', () => {
    it('a title no item has, naming it', async () => {
      const title = unique('missing');
      resetSent();
      expect(await refusal(call('deleteItem', { title }))).toEqual(refused('notFound', title));
      expect(sent('itemDeleted')).toEqual([]);
    });

    it('a title two items share, saying how many', async () => {
      const title = unique('shared');
      await call('createItem', { title });
      await call('createItem', { title });
      resetSent();
      const { code, reason: why } = await refusal(call('deleteItem', { title }));
      expect(code).toBe('conflict');
      expect(why.replace(title, '')).toContain('2');
      expect((await found(title)).length).toBe(2);
      expect(sent('itemDeleted')).toEqual([]);
    });

    it('without a title', async () => {
      expect(await refusal(call('deleteItem', {}))).toEqual(refused('validation', 'title'));
    });

    it('an empty title', async () => {
      expect(await refusal(call('deleteItem', { title: '' }))).toEqual(refused('validation', 'title'));
    });

    it('a title set to null', async () => {
      expect(await refusal(call('deleteItem', { title: null }))).toEqual(refused('validation', 'title'));
    });
  });

  describe("the previous contract's data", () => {
    it('removes the item the previous pre specs added', async () => {
      const title = 'Pre item (control)';
      const { id } = await call('getItem', { title });
      expect(await call('deleteItem', { title })).toEqual(jasmine.objectContaining({ id, title }));
      expect(await found(title)).toEqual([]);
    });
  });
});

contract.describe('deleteItemAdvanced', () => {
  beforeEach(standIns);

  it('removes the item with that id, and announces it', async () => {
    const title = unique('delete by id');
    const { id } = await call('createItem', { title });
    resetSent();
    expect(await call('deleteItemAdvanced', { itemId: id })).toEqual(jasmine.objectContaining({ id, title, status: jasmine.any(String) }));
    expect(await found(title)).toEqual([]);
    expect(sent('itemDeleted')).toEqual([jasmine.objectContaining({ itemId: id, title })]);
  });

  describe('refuses, and deletes nothing', () => {
    it('an id no item has', async () => {
      resetSent();
      expect(await refusal(call('deleteItemAdvanced', { itemId: MISSING_ID }))).toEqual(refused('notFound', MISSING_ID));
      expect(sent('itemDeleted')).toEqual([]);
    });

    it('without an id', async () => {
      expect(await refusal(call('deleteItemAdvanced', {}))).toEqual(refused('validation', 'itemId'));
    });

    it('an empty id', async () => {
      expect(await refusal(call('deleteItemAdvanced', { itemId: '' }))).toEqual(refused('validation', 'itemId'));
    });
  });

  describe("the previous contract's data", () => {
    it('removes an item the previous pre specs added, by its id', async () => {
      const title = 'Pre batch item one (control)';
      const { id } = await call('getItem', { title });
      expect(await call('deleteItemAdvanced', { itemId: id })).toEqual(jasmine.objectContaining({ id, title }));
      expect(await found(title)).toEqual([]);
    });
  });
});

contract.describe('deleteItemsAdvanced', () => {
  beforeEach(standIns);

  it('removes every item it is given, reports each and announces each', async () => {
    const titles = [unique('batch delete one'), unique('batch delete two')];
    const one = await call('createItem', { title: titles[0] });
    const two = await call('createItem', { title: titles[1] });
    resetSent();
    expect(await call('deleteItemsAdvanced', { items: [{ itemId: one.id }, { itemId: two.id }] })).toEqual(jasmine.objectContaining({
      items: [jasmine.objectContaining({ index: 0, id: one.id }), jasmine.objectContaining({ index: 1, id: two.id })],
      succeeded: 2,
      failed: 0
    }));
    expect(await found(titles[0])).toEqual([]);
    expect(await found(titles[1])).toEqual([]);
    expect(sent('itemDeleted').map((data) => data.itemId)).toEqual([one.id, two.id]);
  });

  describe('refuses the whole list, and deletes none of it', () => {
    it('when one id matches no item', async () => {
      const title = unique('batch delete kept');
      const item = await call('createItem', { title });
      expect(await refusal(call('deleteItemsAdvanced', { items: [{ itemId: item.id }, { itemId: MISSING_ID }] }))).toEqual(refused('notFound', MISSING_ID));
      expect(await found(title)).toEqual([jasmine.objectContaining({ id: item.id })]);
    });

    it('when the same item is listed twice', async () => {
      const title = unique('batch delete twice');
      const item = await call('createItem', { title });
      expect((await refusal(call('deleteItemsAdvanced', { items: [{ itemId: item.id }, { itemId: item.id }] }))).code).toBe('validation');
      expect(await found(title)).toEqual([jasmine.objectContaining({ id: item.id })]);
    });

    it('when an entry has no id', async () => {
      expect(await refusal(call('deleteItemsAdvanced', { items: [{}] }))).toEqual(refused('validation', 'itemId'));
    });

    it('when it is empty', async () => {
      expect(await refusal(call('deleteItemsAdvanced', { items: [] }))).toEqual(refused('validation', 'items'));
    });
  });

  describe("the previous contract's data", () => {
    it('removes items the previous pre specs added', async () => {
      const titles = ['Pre batch item two (control)', 'Pre item to stay first (control)'];
      const ids = [];
      for (const title of titles) ids.push((await call('getItem', { title })).id);
      expect(await call('deleteItemsAdvanced', { items: ids.map((itemId) => ({ itemId })) })).toEqual(jasmine.objectContaining({ succeeded: 2, failed: 0 }));
      for (const title of titles) expect(await found(title)).toEqual([]);
    });
  });
});
