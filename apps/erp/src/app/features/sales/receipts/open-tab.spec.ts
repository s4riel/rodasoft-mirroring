import { openTab } from './open-tab';

describe('openTab', () => {
  afterEach(() => jest.restoreAllMocks());

  it('opens the url in a new tab and cuts the new tab off from this one', () => {
    const tab = { opener: window } as unknown as Window;
    const open = jest.spyOn(window, 'open').mockReturnValue(tab);
    expect(openTab('/sales/receipts/s1/print')).toBe(tab);
    expect(open).toHaveBeenCalledWith('/sales/receipts/s1/print', '_blank');
    expect(tab.opener).toBeNull();
  });

  it('never passes the noopener feature, which would hide a blocked popup behind a null answer', () => {
    const open = jest.spyOn(window, 'open').mockReturnValue({} as Window);
    openTab('/x');
    expect(open.mock.calls[0]).toHaveLength(2);
  });

  it('answers null when the browser blocks the tab', () => {
    jest.spyOn(window, 'open').mockReturnValue(null);
    expect(openTab('/x')).toBeNull();
  });
});
