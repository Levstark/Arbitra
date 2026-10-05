/**
 * The few Chrome extension APIs the Arbitra Companion uses (no @types/chrome dependency).
 * Deliberately small: tabs.query (active tab only), scripting.executeScript (activeTab),
 * storage.local, tabs.create and permissions for the Arbitra origin.
 */
declare namespace chrome {
  namespace tabs {
    interface Tab {
      id?: number;
      url?: string;
      title?: string;
    }
    function query(q: { active: boolean; currentWindow: boolean }): Promise<Tab[]>;
    function create(p: { url: string }): Promise<Tab>;
  }
  namespace scripting {
    interface InjectionResult<T> {
      result?: T;
    }
    function executeScript<A extends unknown[], T>(d: { target: { tabId: number }; files?: string[]; func?: (...args: A) => T; args?: A }): Promise<Array<InjectionResult<T>>>;
  }
  namespace storage {
    const local: {
      get(keys: string[] | string): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
      remove(keys: string[] | string): Promise<void>;
    };
  }
  namespace permissions {
    function contains(p: { origins: string[] }): Promise<boolean>;
    function request(p: { origins: string[] }): Promise<boolean>;
  }
  namespace runtime {
    const lastError: { message?: string } | undefined;
  }
}
