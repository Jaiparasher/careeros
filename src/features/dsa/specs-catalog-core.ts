import type { InternalDSAProblemSpec } from './specs-types'

/**
 * First half of CareerOS original DSA specifications (12 foundational problems).
 * Every description, example, hint, editorial, starter stub, and test suite is authored
 * originally for CareerOS without copying third-party problem statements or editorials.
 */
export const CORE_DSA_SPECS_PART_1: readonly InternalDSAProblemSpec[] = [
  {
    slug: 'two-sum',
    title: 'Two Sum',
    difficulty: 'easy',
    patterns: ['Array', 'Hash Table'],
    collection: 'core-dsa',
    estimatedMinutes: 15,
    isSystem: true,
    statementMd:
      'Given an array of integers `nums` and an integer `target`, find the zero-based indices `(i, j)` with `i < j` such that `nums[i] + nums[j] == target`. Exactly one valid pair is guaranteed to exist, and the same element index may not be used twice.',
    constraints: [
      '2 <= nums.length <= 10^4',
      '-10^9 <= nums[k] <= 10^9',
      '-10^9 <= target <= 10^9',
      'Return the two indices ordered [smaller, larger].',
    ],
    examples: [
      {
        input: 'nums = [2, 7, 11, 15], target = 9',
        output: '[0,1]',
        explanation: 'nums[0] + nums[1] = 2 + 7 = 9.',
      },
      {
        input: 'nums = [3, 2, 4], target = 6',
        output: '[1,2]',
      },
    ],
    hints: [
      {
        level: 1,
        title: 'Reframe the lookup condition',
        body: 'For each number x at index i, you only need to know whether (target - x) has already appeared.',
      },
      {
        level: 2,
        title: 'Choose an O(1) lookup structure',
        body: 'Maintain a hash map mapping seen element value -> its index as you iterate once from left to right.',
      },
      {
        level: 3,
        title: 'Order check avoids self-pairing',
        body: 'Check map.containsKey(target - nums[i]) BEFORE inserting nums[i] -> i so an element cannot match itself on duplicates like [3, 3].',
      },
    ],
    editorial: {
      approachTitle: 'Single-Pass Complement Hash Map',
      summary:
        'Scan `nums` once while storing previously visited `(value -> index)` entries in a hash map. At each index `i`, compute `complement = target - nums[i]` and check the map before adding `nums[i]`.',
      walkthroughSteps: [
        'Initialize an empty hash map `seen`.',
        'For `i` from `0` to `nums.length - 1`: let `need = target - nums[i]`.',
        'If `need` exists in `seen`, return `[seen.get(need), i]`.',
        'Otherwise store `seen.put(nums[i], i)` and continue.',
      ],
      timeComplexity: 'O(n)',
      spaceComplexity: 'O(n)',
      commonMistakes: [
        'Returning the same index twice on duplicate values (`target = 6`, `nums = [3, 2]`).',
        'Sorting the array directly, which loses original indices unless pairs are stored.',
      ],
    },
    optimalTimeComplexity: 'O(n)',
    optimalSpaceComplexity: 'O(n)',
    timeLimitMs: 2000,
    memoryLimitKb: 262144,
    starterCode: {
      Java: `import java.util.*;

class Solution {
    public int[] twoSum(int[] nums, int target) {
        // Write your solution here
        return new int[]{};
    }
}`,
      'C++': `#include <vector>
#include <unordered_map>
using namespace std;

class Solution {
public:
    vector<int> twoSum(vector<int>& nums, int target) {
        // Write your solution here
        return {};
    }
};`,
      Python: `class Solution:
    def twoSum(self, nums: list[int], target: int) -> list[int]:
        # Write your solution here
        return []`,
      JavaScript: `function twoSum(nums, target) {
  // Write your solution here
  return [];
}`,
    },
    driverCode: {
      Java: `
import java.io.*;
import java.util.*;

public class Main {
    public static void main(String[] args) throws Exception {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        String line1 = br.readLine();
        String line2 = br.readLine();
        int[] nums = parseIntArray(line1);
        int target = Integer.parseInt(line2.trim());
        int[] ans = new Solution().twoSum(nums, target);
        Arrays.sort(ans);
        System.out.println("[" + ans[0] + "," + ans[1] + "]");
    }
    static int[] parseIntArray(String s) {
        if (s == null || s.trim().isEmpty()) return new int[0];
        String[] parts = s.trim().split("\\\\s+");
        int[] out = new int[parts.length];
        for (int i = 0; i < parts.length; i++) out[i] = Integer.parseInt(parts[i]);
        return out;
    }
}`,
      'C++': `
#include <iostream>
#include <sstream>
#include <string>
#include <algorithm>
int main() {
    std::string line1, line2;
    std::getline(std::cin, line1);
    std::getline(std::cin, line2);
    std::istringstream iss(line1);
    std::vector<int> nums;
    int x;
    while (iss >> x) nums.push_back(x);
    int target = std::stoi(line2);
    auto ans = Solution().twoSum(nums, target);
    std::sort(ans.begin(), ans.end());
    std::cout << "[" << ans[0] << "," << ans[1] << "]\\n";
    return 0;
}`,
      Python: `
import sys
lines = sys.stdin.read().strip().splitlines()
nums = [int(x) for x in lines[0].split()]
target = int(lines[1].strip())
ans = sorted(Solution().twoSum(nums, target))
print(f"[{ans[0]},{ans[1]}]")`,
      JavaScript: `
const fs = require('fs');
const lines = fs.readFileSync(0, 'utf8').trim().split(/\\r?\\n/);
const nums = lines[0].trim().split(/\\s+/).map(Number);
const target = Number(lines[1].trim());
const ans = twoSum(nums, target).slice().sort((a, b) => a - b);
console.log(\`[\${ans[0]},\${ans[1]}]\`);`,
    },
    sampleTests: [
      {
        orderIndex: 0,
        inputText: '2 7 11 15\n9',
        expectedOutput: '[0,1]',
        explanation: 'First two numbers sum to 9.',
      },
      {
        orderIndex: 1,
        inputText: '3 2 4\n6',
        expectedOutput: '[1,2]',
      },
    ],
    hiddenTests: [
      { orderIndex: 0, inputText: '3 3\n6', expectedOutput: '[0,1]' },
      { orderIndex: 1, inputText: '-5 8 12 -3 4\n-1', expectedOutput: '[0,4]' },
      { orderIndex: 2, inputText: '1000000000 -1000000000 5\n0', expectedOutput: '[0,1]' },
    ],
  },
  {
    slug: 'valid-parentheses',
    title: 'Valid Parentheses',
    difficulty: 'easy',
    patterns: ['String', 'Stack'],
    collection: 'core-dsa',
    estimatedMinutes: 15,
    isSystem: true,
    statementMd:
      'Given a string `s` consisting solely of bracket characters `(`, `)`, `{`, `}`, `[`, and `]`, determine whether every opening bracket is matched with the same type of closing bracket in proper nested LIFO order.',
    constraints: [
      '1 <= s.length <= 10^4',
      'Characters in s belong strictly to ()[]{}.',
    ],
    examples: [
      { input: 's = "()[]{}"', output: 'true' },
      { input: 's = "([)]"', output: 'false', explanation: 'Interleaved closing bracket violates LIFO nesting.' },
    ],
    hints: [
      { level: 1, title: 'Track the most recent unclosed opener', body: 'When encountering a closing bracket, it must match the latest unmatched opening bracket.' },
      { level: 2, title: 'Use a Stack / ArrayDeque', body: 'Push opening brackets onto a stack; pop and verify type matching on closing brackets.' },
      { level: 3, title: 'Verify stack emptiness at the end', body: 'Also guard against closing on an empty stack and check `stack.isEmpty()` after scanning all characters.' },
    ],
    editorial: {
      approachTitle: 'LIFO Stack Matching',
      summary: 'Push expected closing brackets when reading openers, then verify stack top equality on closers.',
      walkthroughSteps: [
        'Initialize an empty character stack (`ArrayDeque<Character>` in Java).',
        'For each opening bracket `(`, `{`, `[`, push its corresponding closer `)`, `}`, `]`.',
        'For any closer, if the stack is empty or `stack.pop() != ch`, return `false`.',
        'Return `stack.isEmpty()` once all characters are processed.',
      ],
      timeComplexity: 'O(n)',
      spaceComplexity: 'O(n)',
      commonMistakes: [
        'Using simple bracket-type counters without preserving nesting order (fails on `([)]`).',
        'Forgetting leftover unclosed openers like `"((("`.',
      ],
    },
    optimalTimeComplexity: 'O(n)',
    optimalSpaceComplexity: 'O(n)',
    timeLimitMs: 2000,
    memoryLimitKb: 262144,
    starterCode: {
      Java: `import java.util.*;

class Solution {
    public boolean isValid(String s) {
        // Write your solution here
        return false;
    }
}`,
      'C++': `#include <string>
#include <stack>
using namespace std;

class Solution {
public:
    bool isValid(string s) {
        // Write your solution here
        return false;
    }
};`,
      Python: `class Solution:
    def isValid(self, s: str) -> bool:
        # Write your solution here
        return False`,
      JavaScript: `function isValid(s) {
  // Write your solution here
  return false;
}`,
    },
    driverCode: {
      Java: `
import java.io.*;
public class Main {
    public static void main(String[] args) throws Exception {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        String s = br.readLine();
        if (s == null) s = "";
        System.out.println(new Solution().isValid(s.trim()) ? "true" : "false");
    }
}`,
      'C++': `
#include <iostream>
#include <string>
int main() {
    std::string s;
    std::getline(std::cin, s);
    std::cout << (Solution().isValid(s) ? "true" : "false") << "\\n";
    return 0;
}`,
      Python: `
import sys
s = sys.stdin.read().strip()
print("true" if Solution().isValid(s) else "false")`,
      JavaScript: `
const fs = require('fs');
const s = fs.readFileSync(0, 'utf8').trim();
console.log(isValid(s) ? 'true' : 'false');`,
    },
    sampleTests: [
      { orderIndex: 0, inputText: '()[]{}', expectedOutput: 'true' },
      { orderIndex: 1, inputText: '([)]', expectedOutput: 'false' },
    ],
    hiddenTests: [
      { orderIndex: 0, inputText: '{[()()]}', expectedOutput: 'true' },
      { orderIndex: 1, inputText: '(((', expectedOutput: 'false' },
      { orderIndex: 2, inputText: ']', expectedOutput: 'false' },
    ],
  },
  {
    slug: 'best-time-to-buy-and-sell-stock',
    title: 'Best Time to Buy and Sell Stock',
    difficulty: 'easy',
    patterns: ['Array', 'Dynamic Programming'],
    collection: 'core-dsa',
    estimatedMinutes: 15,
    isSystem: true,
    statementMd:
      'Given an integer array `prices` where `prices[i]` is an asset price on day `i`, compute the maximum possible profit from executing at most one buy followed later by one sell. Return `0` if no profitable trade exists.',
    constraints: [
      '1 <= prices.length <= 10^5',
      '0 <= prices[i] <= 10^4',
    ],
    examples: [
      { input: 'prices = [7, 1, 5, 3, 6, 4]', output: '5', explanation: 'Buy on day 1 (price 1), sell on day 4 (price 6).' },
      { input: 'prices = [7, 6, 4, 3, 1]', output: '0', explanation: 'Monotonically decreasing prices yield zero profit.' },
    ],
    hints: [
      { level: 1, title: 'Fix the sell day', body: 'If you sell on day i, what single number from days 0..i-1 maximizes your profit?' },
      { level: 2, title: 'Track running minimum', body: 'Maintain `minPrice` seen so far and update `maxProfit = max(maxProfit, price - minPrice)` in a single pass.' },
      { level: 3, title: 'Single-day / empty protection', body: 'Initialize `minPrice = Integer.MAX_VALUE` and `best = 0` so declining prices cleanly return 0.' },
    ],
    editorial: {
      approachTitle: 'One-Pass Running Minimum',
      summary: 'Keep the lowest buy price encountered prior to the current index and evaluate selling today.',
      walkthroughSteps: [
        'Initialize `minPrice = +infinity` and `maxProfit = 0`.',
        'For each `p` in `prices`: update `minPrice = min(minPrice, p)` and `maxProfit = max(maxProfit, p - minPrice)`.',
        'Return `maxProfit`.',
      ],
      timeComplexity: 'O(n)',
      spaceComplexity: 'O(1)',
      commonMistakes: [
        'Picking global max minus global min even when the max precedes the min.',
        'Nested O(n^2) loops timing out on `10^5` elements.',
      ],
    },
    optimalTimeComplexity: 'O(n)',
    optimalSpaceComplexity: 'O(1)',
    timeLimitMs: 2000,
    memoryLimitKb: 262144,
    starterCode: {
      Java: `class Solution {
    public int maxProfit(int[] prices) {
        // Write your solution here
        return 0;
    }
}`,
      'C++': `#include <vector>
using namespace std;

class Solution {
public:
    int maxProfit(vector<int>& prices) {
        // Write your solution here
        return 0;
    }
};`,
      Python: `class Solution:
    def maxProfit(self, prices: list[int]) -> int:
        # Write your solution here
        return 0`,
      JavaScript: `function maxProfit(prices) {
  // Write your solution here
  return 0;
}`,
    },
    driverCode: {
      Java: `
import java.io.*;
public class Main {
    public static void main(String[] args) throws Exception {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        String line = br.readLine();
        String[] parts = line == null || line.trim().isEmpty() ? new String[0] : line.trim().split("\\\\s+");
        int[] prices = new int[parts.length];
        for (int i = 0; i < parts.length; i++) prices[i] = Integer.parseInt(parts[i]);
        System.out.println(new Solution().maxProfit(prices));
    }
}`,
      'C++': `
#include <iostream>
#include <sstream>
#include <string>
int main() {
    std::string line;
    std::getline(std::cin, line);
    std::istringstream iss(line);
    std::vector<int> p;
    int x;
    while (iss >> x) p.push_back(x);
    std::cout << Solution().maxProfit(p) << "\\n";
    return 0;
}`,
      Python: `
import sys
prices = [int(x) for x in sys.stdin.read().split()]
print(Solution().maxProfit(prices))`,
      JavaScript: `
const fs = require('fs');
const raw = fs.readFileSync(0, 'utf8').trim();
const prices = raw ? raw.split(/\\s+/).map(Number) : [];
console.log(maxProfit(prices));`,
    },
    sampleTests: [
      { orderIndex: 0, inputText: '7 1 5 3 6 4', expectedOutput: '5' },
      { orderIndex: 1, inputText: '7 6 4 3 1', expectedOutput: '0' },
    ],
    hiddenTests: [
      { orderIndex: 0, inputText: '5', expectedOutput: '0' },
      { orderIndex: 1, inputText: '2 4 1 7', expectedOutput: '6' },
      { orderIndex: 2, inputText: '1 2 3 4 5', expectedOutput: '4' },
    ],
  },
  {
    slug: 'valid-palindrome',
    title: 'Valid Palindrome',
    difficulty: 'easy',
    patterns: ['Two Pointers', 'String'],
    collection: 'core-dsa',
    estimatedMinutes: 15,
    isSystem: true,
    statementMd:
      'Given an arbitrary string `s`, ignore all non-alphanumeric characters and treat uppercase letters identically to lowercase letters. Return `true` if the filtered characters read the same forwards and backwards, or `false` otherwise.',
    constraints: [
      '1 <= s.length <= 2 * 10^5',
      'Printable ASCII characters only.',
    ],
    examples: [
      { input: 's = "A man, a plan, a canal: Panama"', output: 'true' },
      { input: 's = "race a car"', output: 'false' },
    ],
    hints: [
      { level: 1, title: 'Compare without extra allocation', body: 'Can you walk inward from both ends instead of allocating a cleaned copy?' },
      { level: 2, title: 'Two-pointer skipping', body: 'Advance `left` while `!isLetterOrDigit(s[left])`, decrement `right` while `!isLetterOrDigit(s[right])`, then compare lowercase characters.' },
      { level: 3, title: 'Loop invariant check', body: 'Always enforce `left < right` inside the skipping loops to avoid index out of bounds on punctuation-only strings.' },
    ],
    editorial: {
      approachTitle: 'In-Place Converging Two Pointers',
      summary: 'Skip non-alphanumeric glyphs symmetrically from left and right and compare case-folded ASCII characters.',
      walkthroughSteps: [
        'Set `left = 0`, `right = s.length() - 1`.',
        'While `left < right`: skip invalid characters on each side while preserving `left < right`.',
        'If `toLowerCase(s[left]) != toLowerCase(s[right])`, return `false`.',
        'Increment `left`, decrement `right`. Return `true` after loop completion.',
      ],
      timeComplexity: 'O(n)',
      spaceComplexity: 'O(1)',
      commonMistakes: [
        'Forgetting numeric digits count as alphanumeric (`"0P"` should return `false`).',
        'Missing `left < right` bounds check inside inner skip loops.',
      ],
    },
    optimalTimeComplexity: 'O(n)',
    optimalSpaceComplexity: 'O(1)',
    timeLimitMs: 2000,
    memoryLimitKb: 262144,
    starterCode: {
      Java: `class Solution {
    public boolean isPalindrome(String s) {
        // Write your solution here
        return false;
    }
}`,
      'C++': `#include <string>
#include <cctype>
using namespace std;

class Solution {
public:
    bool isPalindrome(string s) {
        // Write your solution here
        return false;
    }
};`,
      Python: `class Solution:
    def isPalindrome(self, s: str) -> bool:
        # Write your solution here
        return False`,
      JavaScript: `function isPalindrome(s) {
  // Write your solution here
  return false;
}`,
    },
    driverCode: {
      Java: `
import java.io.*;
public class Main {
    public static void main(String[] args) throws Exception {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        String s = br.readLine();
        if (s == null) s = "";
        System.out.println(new Solution().isPalindrome(s) ? "true" : "false");
    }
}`,
      'C++': `
#include <iostream>
#include <string>
int main() {
    std::string s;
    std::getline(std::cin, s);
    std::cout << (Solution().isPalindrome(s) ? "true" : "false") << "\\n";
    return 0;
}`,
      Python: `
import sys
s = sys.stdin.read().rstrip('\\r\\n')
print("true" if Solution().isPalindrome(s) else "false")`,
      JavaScript: `
const fs = require('fs');
const s = fs.readFileSync(0, 'utf8').replace(/\\r?\\n$/, '');
console.log(isPalindrome(s) ? 'true' : 'false');`,
    },
    sampleTests: [
      { orderIndex: 0, inputText: 'A man, a plan, a canal: Panama', expectedOutput: 'true' },
      { orderIndex: 1, inputText: 'race a car', expectedOutput: 'false' },
    ],
    hiddenTests: [
      { orderIndex: 0, inputText: ' ', expectedOutput: 'true' },
      { orderIndex: 1, inputText: '0P', expectedOutput: 'false' },
      { orderIndex: 2, inputText: '1a2b2a1', expectedOutput: 'true' },
    ],
  },
  {
    slug: 'binary-search',
    title: 'Binary Search',
    difficulty: 'easy',
    patterns: ['Binary Search', 'Array'],
    collection: 'core-dsa',
    estimatedMinutes: 15,
    isSystem: true,
    statementMd:
      'Given an ascending sorted array of distinct integers `nums` and an integer `target`, return the index of `target` in `O(log n)` runtime, or `-1` if `target` is absent.',
    constraints: [
      '1 <= nums.length <= 10^4',
      'All elements in nums are distinct and strictly increasing.',
      '-10^4 < nums[i], target < 10^4',
    ],
    examples: [
      { input: 'nums = [-1, 0, 3, 5, 9, 12], target = 9', output: '4' },
      { input: 'nums = [-1, 0, 3, 5, 9, 12], target = 2', output: '-1' },
    ],
    hints: [
      { level: 1, title: 'Halve the search interval', body: 'Inspect `mid = lo + (hi - lo) / 2` to discard half of the remaining indices each step.' },
      { level: 2, title: 'Keep inclusive bounds consistent', body: 'If using `lo <= hi`, always update `lo = mid + 1` or `hi = mid - 1` to guarantee termination.' },
      { level: 3, title: 'Overflow-safe midpoint', body: 'In Java/C++, compute `lo + (hi - lo) / 2` instead of `(lo + hi) / 2`.' },
    ],
    editorial: {
      approachTitle: 'Closed-Interval Binary Search',
      summary: 'Maintain `[lo, hi]` search boundaries and halve the interval on each comparison.',
      walkthroughSteps: [
        'Set `lo = 0`, `hi = nums.length - 1`.',
        'While `lo <= hi`: `mid = lo + (hi - lo) / 2`.',
        'If `nums[mid] == target`, return `mid`; if less, `lo = mid + 1`; else `hi = mid - 1`.',
        'Return `-1`.',
      ],
      timeComplexity: 'O(log n)',
      spaceComplexity: 'O(1)',
      commonMistakes: [
        'Off-by-one loop condition (`lo < hi` missing single-element checks).',
        'Setting `lo = mid` instead of `mid + 1`, causing an infinite loop.',
      ],
    },
    optimalTimeComplexity: 'O(log n)',
    optimalSpaceComplexity: 'O(1)',
    timeLimitMs: 2000,
    memoryLimitKb: 262144,
    starterCode: {
      Java: `class Solution {
    public int search(int[] nums, int target) {
        // Write your solution here
        return -1;
    }
}`,
      'C++': `#include <vector>
using namespace std;

class Solution {
public:
    int search(vector<int>& nums, int target) {
        // Write your solution here
        return -1;
    }
};`,
      Python: `class Solution:
    def search(self, nums: list[int], target: int) -> int:
        # Write your solution here
        return -1`,
      JavaScript: `function search(nums, target) {
  // Write your solution here
  return -1;
}`,
    },
    driverCode: {
      Java: `
import java.io.*;
public class Main {
    public static void main(String[] args) throws Exception {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        String line1 = br.readLine();
        String line2 = br.readLine();
        String[] parts = line1.trim().split("\\\\s+");
        int[] nums = new int[parts.length];
        for (int i = 0; i < parts.length; i++) nums[i] = Integer.parseInt(parts[i]);
        int target = Integer.parseInt(line2.trim());
        System.out.println(new Solution().search(nums, target));
    }
}`,
      'C++': `
#include <iostream>
#include <sstream>
#include <string>
int main() {
    std::string line1, line2;
    std::getline(std::cin, line1);
    std::getline(std::cin, line2);
    std::istringstream iss(line1);
    std::vector<int> nums;
    int x;
    while (iss >> x) nums.push_back(x);
    std::cout << Solution().search(nums, std::stoi(line2)) << "\\n";
    return 0;
}`,
      Python: `
import sys
lines = sys.stdin.read().strip().splitlines()
nums = [int(x) for x in lines[0].split()]
target = int(lines[1].strip())
print(Solution().search(nums, target))`,
      JavaScript: `
const fs = require('fs');
const lines = fs.readFileSync(0, 'utf8').trim().split(/\\r?\\n/);
const nums = lines[0].trim().split(/\\s+/).map(Number);
console.log(search(nums, Number(lines[1].trim())));`,
    },
    sampleTests: [
      { orderIndex: 0, inputText: '-1 0 3 5 9 12\n9', expectedOutput: '4' },
      { orderIndex: 1, inputText: '-1 0 3 5 9 12\n2', expectedOutput: '-1' },
    ],
    hiddenTests: [
      { orderIndex: 0, inputText: '5\n5', expectedOutput: '0' },
      { orderIndex: 1, inputText: '5\n-5', expectedOutput: '-1' },
      { orderIndex: 2, inputText: '1 3 5 7 9\n1', expectedOutput: '0' },
    ],
  },
  {
    slug: 'maximum-subarray',
    title: 'Maximum Subarray',
    difficulty: 'medium',
    patterns: ['Array', 'Dynamic Programming'],
    collection: 'core-dsa',
    estimatedMinutes: 20,
    isSystem: true,
    statementMd:
      'Given a non-empty integer array `nums` (which may contain negative numbers), compute the largest possible sum of any contiguous non-empty subarray.',
    constraints: [
      '1 <= nums.length <= 10^5',
      '-10^4 <= nums[i] <= 10^4',
    ],
    examples: [
      { input: 'nums = [-2, 1, -3, 4, -1, 2, 1, -5, 4]', output: '6', explanation: 'Subarray [4, -1, 2, 1] sums to 6.' },
      { input: 'nums = [-3, -1, -2]', output: '-1' },
    ],
    hints: [
      { level: 1, title: 'Ending-here decision', body: 'When extending to index i, either append nums[i] to the best subarray ending at i-1 or start fresh at nums[i].' },
      { level: 2, title: 'Kadane state transition', body: '`cur = max(nums[i], cur + nums[i])` and `best = max(best, cur)`.' },
      { level: 3, title: 'All-negative arrays', body: 'Initialize both `cur` and `best` to `nums[0]`, not `0`, so all-negative inputs return the largest negative value rather than 0.' },
    ],
    editorial: {
      approachTitle: "Kadane's Linear Dynamic Programming",
      summary: 'Discard negative running prefixes while tracking the maximum subarray ending at every index.',
      walkthroughSteps: [
        'Initialize `currentSum = nums[0]` and `maxSum = nums[0]`.',
        'Loop `i = 1 .. nums.length - 1`: `currentSum = max(nums[i], currentSum + nums[i])`.',
        'Update `maxSum = max(maxSum, currentSum)`. Return `maxSum`.',
      ],
      timeComplexity: 'O(n)',
      spaceComplexity: 'O(1)',
      commonMistakes: ['Initializing `maxSum = 0`, which breaks `[-5, -2]` test cases.'],
    },
    optimalTimeComplexity: 'O(n)',
    optimalSpaceComplexity: 'O(1)',
    timeLimitMs: 2000,
    memoryLimitKb: 262144,
    starterCode: {
      Java: `class Solution {
    public int maxSubArray(int[] nums) {
        // Write your solution here
        return 0;
    }
}`,
      'C++': `#include <vector>
using namespace std;

class Solution {
public:
    int maxSubArray(vector<int>& nums) {
        // Write your solution here
        return 0;
    }
};`,
      Python: `class Solution:
    def maxSubArray(self, nums: list[int]) -> int:
        # Write your solution here
        return 0`,
      JavaScript: `function maxSubArray(nums) {
  // Write your solution here
  return 0;
}`,
    },
    driverCode: {
      Java: `
import java.io.*;
public class Main {
    public static void main(String[] args) throws Exception {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        String[] parts = br.readLine().trim().split("\\\\s+");
        int[] nums = new int[parts.length];
        for (int i = 0; i < parts.length; i++) nums[i] = Integer.parseInt(parts[i]);
        System.out.println(new Solution().maxSubArray(nums));
    }
}`,
      'C++': `
#include <iostream>
#include <sstream>
#include <string>
int main() {
    std::string line;
    std::getline(std::cin, line);
    std::istringstream iss(line);
    std::vector<int> nums;
    int x;
    while (iss >> x) nums.push_back(x);
    std::cout << Solution().maxSubArray(nums) << "\\n";
    return 0;
}`,
      Python: `
import sys
nums = [int(x) for x in sys.stdin.read().split()]
print(Solution().maxSubArray(nums))`,
      JavaScript: `
const fs = require('fs');
const nums = fs.readFileSync(0, 'utf8').trim().split(/\\s+/).map(Number);
console.log(maxSubArray(nums));`,
    },
    sampleTests: [
      { orderIndex: 0, inputText: '-2 1 -3 4 -1 2 1 -5 4', expectedOutput: '6' },
      { orderIndex: 1, inputText: '-3 -1 -2', expectedOutput: '-1' },
    ],
    hiddenTests: [
      { orderIndex: 0, inputText: '1', expectedOutput: '1' },
      { orderIndex: 1, inputText: '5 4 -1 7 8', expectedOutput: '23' },
      { orderIndex: 2, inputText: '-10 -20 -3 -40', expectedOutput: '-3' },
    ],
  },
  {
    slug: 'product-of-array-except-self',
    title: 'Product of Array Except Self',
    difficulty: 'medium',
    patterns: ['Array', 'Prefix Sum'],
    collection: 'core-dsa',
    estimatedMinutes: 25,
    isSystem: true,
    statementMd:
      'Given an integer array `nums`, produce an output array `answer` of identical length where `answer[i]` equals the product of all entries in `nums` except `nums[i]`. Do not use division, and solve in `O(n)` time.',
    constraints: [
      '2 <= nums.length <= 10^5',
      '-30 <= nums[i] <= 30',
      'All prefix, suffix, and total products fit in a signed 32-bit integer.',
    ],
    examples: [
      { input: 'nums = [1, 2, 3, 4]', output: '[24,12,8,6]' },
      { input: 'nums = [-1, 1, 0, -3, 3]', output: '[0,0,9,0,0]' },
    ],
    hints: [
      { level: 1, title: 'Split product at index i', body: 'Every output entry is `(product of elements strictly left of i) * (product of elements strictly right of i)`.' },
      { level: 2, title: 'Two linear sweeps', body: 'First write left-prefix products into `ans[i]`, then walk right-to-left multiplying by a running `suffix` accumulator.' },
      { level: 3, title: 'Zero elements work automatically', body: 'Unlike division-by-element approaches, prefix*suffix multiplication requires zero special cases when zeros exist.' },
    ],
    editorial: {
      approachTitle: 'Prefix & Suffix Accumulation in Output Array',
      summary: 'Store prefix products into the result array during a forward pass, then multiply suffix products in a reverse pass for `O(1)` extra space.',
      walkthroughSteps: [
        'Initialize `res[0] = 1`; for `i = 1..n-1`, set `res[i] = res[i - 1] * nums[i - 1]`.',
        'Set `suffix = 1`; for `i = n-1..0`, set `res[i] *= suffix` and `suffix *= nums[i]`.',
        'Return `res`.',
      ],
      timeComplexity: 'O(n)',
      spaceComplexity: 'O(1) auxiliary space',
      commonMistakes: ['Using division (`total / nums[i]`), which fails on zeros and violates problem constraints.'],
    },
    optimalTimeComplexity: 'O(n)',
    optimalSpaceComplexity: 'O(1)',
    timeLimitMs: 2000,
    memoryLimitKb: 262144,
    starterCode: {
      Java: `class Solution {
    public int[] productExceptSelf(int[] nums) {
        // Write your solution here
        return new int[0];
    }
}`,
      'C++': `#include <vector>
using namespace std;

class Solution {
public:
    vector<int> productExceptSelf(vector<int>& nums) {
        // Write your solution here
        return {};
    }
};`,
      Python: `class Solution:
    def productExceptSelf(self, nums: list[int]) -> list[int]:
        # Write your solution here
        return []`,
      JavaScript: `function productExceptSelf(nums) {
  // Write your solution here
  return [];
}`,
    },
    driverCode: {
      Java: `
import java.io.*;
public class Main {
    public static void main(String[] args) throws Exception {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        String[] parts = br.readLine().trim().split("\\\\s+");
        int[] nums = new int[parts.length];
        for (int i = 0; i < parts.length; i++) nums[i] = Integer.parseInt(parts[i]);
        int[] ans = new Solution().productExceptSelf(nums);
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < ans.length; i++) {
            if (i > 0) sb.append(",");
            sb.append(ans[i]);
        }
        sb.append("]");
        System.out.println(sb.toString());
    }
}`,
      'C++': `
#include <iostream>
#include <sstream>
#include <string>
int main() {
    std::string line;
    std::getline(std::cin, line);
    std::istringstream iss(line);
    std::vector<int> nums;
    int x;
    while (iss >> x) nums.push_back(x);
    auto ans = Solution().productExceptSelf(nums);
    std::cout << "[";
    for (size_t i = 0; i < ans.size(); i++) {
        if (i) std::cout << ",";
        std::cout << ans[i];
    }
    std::cout << "]\\n";
    return 0;
}`,
      Python: `
import sys
nums = [int(x) for x in sys.stdin.read().split()]
ans = Solution().productExceptSelf(nums)
print("[" + ",".join(str(x) for x in ans) + "]")`,
      JavaScript: `
const fs = require('fs');
const nums = fs.readFileSync(0, 'utf8').trim().split(/\\s+/).map(Number);
const ans = productExceptSelf(nums).map((v) => Object.is(v, -0) ? 0 : v);
console.log('[' + ans.join(',') + ']');`,
    },
    sampleTests: [
      { orderIndex: 0, inputText: '1 2 3 4', expectedOutput: '[24,12,8,6]' },
      { orderIndex: 1, inputText: '-1 1 0 -3 3', expectedOutput: '[0,0,9,0,0]' },
    ],
    hiddenTests: [
      { orderIndex: 0, inputText: '0 0', expectedOutput: '[0,0]' },
      { orderIndex: 1, inputText: '5 2', expectedOutput: '[2,5]' },
    ],
  },
  {
    slug: '3sum',
    title: '3Sum',
    difficulty: 'medium',
    patterns: ['Two Pointers', 'Sorting', 'Array'],
    collection: 'core-dsa',
    estimatedMinutes: 30,
    isSystem: true,
    statementMd:
      'Given an integer array `nums`, return all distinct triplets `[a, b, c]` formed by three distinct indices such that `a + b + c == 0`. Triplets in the returned list must not contain duplicates.',
    constraints: [
      '3 <= nums.length <= 3000',
      '-10^5 <= nums[i] <= 10^5',
    ],
    examples: [
      { input: 'nums = [-1, 0, 1, 2, -1, -4]', output: '[[-1,-1,2],[-1,0,1]]' },
      { input: 'nums = [0, 1, 1]', output: '[]' },
    ],
    hints: [
      { level: 1, title: 'Sort to unlock deduplication and monotonicity', body: 'Sorting first costs O(n log n) and lets you avoid a Set of tuples while scanning inward.' },
      { level: 2, title: 'Anchor one value, solve 2Sum', body: 'Fix `nums[i]`, then run converging `left`/`right` pointers over `(i+1 .. n-1)` targeting `-nums[i]`.' },
      { level: 3, title: 'Skip repeated anchors and matched pairs', body: 'Skip `nums[i] == nums[i-1]` and advance `left`/`right` past identical adjacent elements after recording a triplet.' },
    ],
    editorial: {
      approachTitle: 'Sorted Anchor + Two Pointers',
      summary: 'Sort the array, iterate unique anchor indices, and solve sorted 2Sum with duplicate-skipping two pointers.',
      walkthroughSteps: [
        'Sort `nums` ascending.',
        'For `i` from `0` to `n - 3`: break early if `nums[i] > 0`; continue if `i > 0 && nums[i] == nums[i - 1]`.',
        'Run `l = i + 1`, `r = n - 1`: move `l` right if sum < 0, `r` left if sum > 0, or record triplet and skip matching neighbors on `== 0`.',
      ],
      timeComplexity: 'O(n^2)',
      spaceComplexity: 'O(1) auxiliary (ignoring sort & output)',
      commonMistakes: [
        'Skipping duplicate `nums[l]` BEFORE recording the current triplet.',
        'Including identical reversed/duplicate triplets in the result.',
      ],
    },
    optimalTimeComplexity: 'O(n^2)',
    optimalSpaceComplexity: 'O(1)',
    timeLimitMs: 2000,
    memoryLimitKb: 262144,
    starterCode: {
      Java: `import java.util.*;

class Solution {
    public List<List<Integer>> threeSum(int[] nums) {
        // Write your solution here
        return new ArrayList<>();
    }
}`,
      'C++': `#include <vector>
#include <algorithm>
using namespace std;

class Solution {
public:
    vector<vector<int>> threeSum(vector<int>& nums) {
        // Write your solution here
        return {};
    }
};`,
      Python: `class Solution:
    def threeSum(self, nums: list[int]) -> list[list[int]]:
        # Write your solution here
        return []`,
      JavaScript: `function threeSum(nums) {
  // Write your solution here
  return [];
}`,
    },
    driverCode: {
      Java: `
import java.io.*;
import java.util.*;
public class Main {
    public static void main(String[] args) throws Exception {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        String[] parts = br.readLine().trim().split("\\\\s+");
        int[] nums = new int[parts.length];
        for (int i = 0; i < parts.length; i++) nums[i] = Integer.parseInt(parts[i]);
        List<List<Integer>> res = new Solution().threeSum(nums);
        List<int[]> norm = new ArrayList<>();
        for (List<Integer> t : res) {
            int[] arr = new int[]{t.get(0), t.get(1), t.get(2)};
            Arrays.sort(arr);
            norm.add(arr);
        }
        norm.sort((a, b) -> a[0] != b[0] ? Integer.compare(a[0], b[0]) : (a[1] != b[1] ? Integer.compare(a[1], b[1]) : Integer.compare(a[2], b[2])));
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < norm.size(); i++) {
            if (i > 0) sb.append(",");
            sb.append("[").append(norm.get(i)[0]).append(",").append(norm.get(i)[1]).append(",").append(norm.get(i)[2]).append("]");
        }
        sb.append("]");
        System.out.println(sb.toString());
    }
}`,
      'C++': `
#include <iostream>
#include <sstream>
#include <string>
#include <algorithm>
int main() {
    std::string line;
    std::getline(std::cin, line);
    std::istringstream iss(line);
    std::vector<int> nums;
    int x;
    while (iss >> x) nums.push_back(x);
    auto res = Solution().threeSum(nums);
    for (auto& t : res) std::sort(t.begin(), t.end());
    std::sort(res.begin(), res.end());
    std::cout << "[";
    for (size_t i = 0; i < res.size(); i++) {
        if (i) std::cout << ",";
        std::cout << "[" << res[i][0] << "," << res[i][1] << "," << res[i][2] << "]";
    }
    std::cout << "]\\n";
    return 0;
}`,
      Python: `
import sys
nums = [int(x) for x in sys.stdin.read().split()]
res = sorted(sorted(t) for t in Solution().threeSum(nums))
print("[" + ",".join(f"[{a},{b},{c}]" for a,b,c in res) + "]")`,
      JavaScript: `
const fs = require('fs');
const nums = fs.readFileSync(0, 'utf8').trim().split(/\\s+/).map(Number);
const res = threeSum(nums).map((t) => [...t].sort((a,b) => a-b))
  .sort((a,b) => (a[0]-b[0]) || (a[1]-b[1]) || (a[2]-b[2]));
console.log('[' + res.map((t) => '[' + t.join(',') + ']').join(',') + ']');`,
    },
    sampleTests: [
      { orderIndex: 0, inputText: '-1 0 1 2 -1 -4', expectedOutput: '[[-1,-1,2],[-1,0,1]]' },
      { orderIndex: 1, inputText: '0 1 1', expectedOutput: '[]' },
    ],
    hiddenTests: [
      { orderIndex: 0, inputText: '0 0 0 0', expectedOutput: '[[0,0,0]]' },
      { orderIndex: 1, inputText: '-2 0 1 1 2', expectedOutput: '[[-2,0,2],[-2,1,1]]' },
    ],
  },
  {
    slug: 'merge-intervals',
    title: 'Merge Intervals',
    difficulty: 'medium',
    patterns: ['Intervals', 'Sorting', 'Array'],
    collection: 'core-dsa',
    estimatedMinutes: 20,
    isSystem: true,
    statementMd:
      'Given an array of inclusive intervals `intervals[i] = [start_i, end_i]`, merge every pair of overlapping or touching intervals and return the consolidated non-overlapping intervals ordered by start time.',
    constraints: [
      '1 <= intervals.length <= 10^4',
      '0 <= start_i <= end_i <= 10^4',
    ],
    examples: [
      { input: 'intervals = [[1,3],[2,6],[8,10],[15,18]]', output: '[[1,6],[8,10],[15,18]]' },
      { input: 'intervals = [[1,4],[4,5]]', output: '[[1,5]]' },
    ],
    hints: [
      { level: 1, title: 'Sort by start bound first', body: 'When sorted by `start`, any interval overlapping the current merged range must start immediately adjacent or inside it.' },
      { level: 2, title: 'Extend end bound greedily', body: 'If `next[0] <= current[1]`, extend `current[1] = max(current[1], next[1])`; otherwise push `next` as a new merged interval.' },
      { level: 3, title: 'Mind touching endpoints', body: '`[1, 4]` and `[4, 5]` overlap at `4`, so compare with `<=`, not `<`.' },
    ],
    editorial: {
      approachTitle: 'Start-Sorted Greedy Sweep',
      summary: 'Sort intervals by start coordinate and greedily extend the trailing interval whenever `nextStart <= lastEnd`.',
      walkthroughSteps: [
        'Sort `intervals` ascending by `interval[0]`.',
        'Push `intervals[0]` into `merged`.',
        'For each subsequent `[s, e]`: if `s <= merged.last[1]`, update `merged.last[1] = max(merged.last[1], e)`; else append `[s, e]`.',
      ],
      timeComplexity: 'O(n log n)',
      spaceComplexity: 'O(n)',
      commonMistakes: ['Overwriting `lastEnd = e` instead of `max(lastEnd, e)` when `[1, 10]` wraps `[2, 5]`.'],
    },
    optimalTimeComplexity: 'O(n log n)',
    optimalSpaceComplexity: 'O(n)',
    timeLimitMs: 2000,
    memoryLimitKb: 262144,
    starterCode: {
      Java: `import java.util.*;

class Solution {
    public int[][] merge(int[][] intervals) {
        // Write your solution here
        return new int[0][];
    }
}`,
      'C++': `#include <vector>
#include <algorithm>
using namespace std;

class Solution {
public:
    vector<vector<int>> merge(vector<vector<int>>& intervals) {
        // Write your solution here
        return {};
    }
};`,
      Python: `class Solution:
    def merge(self, intervals: list[list[int]]) -> list[list[int]]:
        # Write your solution here
        return []`,
      JavaScript: `function merge(intervals) {
  // Write your solution here
  return [];
}`,
    },
    driverCode: {
      Java: `
import java.io.*;
import java.util.*;
public class Main {
    public static void main(String[] args) throws Exception {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        List<int[]> list = new ArrayList<>();
        String line;
        while ((line = br.readLine()) != null) {
            line = line.trim();
            if (line.isEmpty()) continue;
            String[] p = line.split("\\\\s+");
            list.add(new int[]{Integer.parseInt(p[0]), Integer.parseInt(p[1])});
        }
        int[][] out = new Solution().merge(list.toArray(new int[0][]));
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < out.length; i++) {
            if (i > 0) sb.append(",");
            sb.append("[").append(out[i][0]).append(",").append(out[i][1]).append("]");
        }
        sb.append("]");
        System.out.println(sb.toString());
    }
}`,
      'C++': `
#include <iostream>
#include <vector>
int main() {
    std::vector<std::vector<int>> ivs;
    int a, b;
    while (std::cin >> a >> b) ivs.push_back({a, b});
    auto out = Solution().merge(ivs);
    std::cout << "[";
    for (size_t i = 0; i < out.size(); i++) {
        if (i) std::cout << ",";
        std::cout << "[" << out[i][0] << "," << out[i][1] << "]";
    }
    std::cout << "]\\n";
    return 0;
}`,
      Python: `
import sys
ivs = [[int(x) for x in ln.split()] for ln in sys.stdin.read().strip().splitlines() if ln.strip()]
out = Solution().merge(ivs)
print("[" + ",".join(f"[{a},{b}]" for a,b in out) + "]")`,
      JavaScript: `
const fs = require('fs');
const ivs = fs.readFileSync(0, 'utf8').trim().split(/\\r?\\n/).filter(Boolean).map((l) => l.trim().split(/\\s+/).map(Number));
const out = merge(ivs);
console.log('[' + out.map((x) => '[' + x[0] + ',' + x[1] + ']').join(',') + ']');`,
    },
    sampleTests: [
      { orderIndex: 0, inputText: '1 3\n2 6\n8 10\n15 18', expectedOutput: '[[1,6],[8,10],[15,18]]' },
      { orderIndex: 1, inputText: '1 4\n4 5', expectedOutput: '[[1,5]]' },
    ],
    hiddenTests: [
      { orderIndex: 0, inputText: '1 10\n2 5\n3 7', expectedOutput: '[[1,10]]' },
      { orderIndex: 1, inputText: '5 7\n1 3\n2 6', expectedOutput: '[[1,7]]' },
    ],
  },
  {
    slug: 'insert-interval',
    title: 'Insert Interval',
    difficulty: 'medium',
    patterns: ['Intervals', 'Array'],
    collection: 'core-dsa',
    estimatedMinutes: 25,
    isSystem: true,
    statementMd:
      'Given an ascending, non-overlapping list of `intervals` and a single interval `newInterval = [start, end]`, insert `newInterval` and merge any overlapping intervals so the returned list remains sorted and disjoint.',
    constraints: [
      '0 <= intervals.length <= 10^4',
      '0 <= start <= end <= 10^5',
    ],
    examples: [
      { input: 'intervals = [[1,3],[6,9]], newInterval = [2,5]', output: '[[1,5],[6,9]]' },
      { input: 'intervals = [[1,2],[3,5],[6,7],[8,10],[12,16]], newInterval = [4,8]', output: '[[1,2],[3,10],[12,16]]' },
    ],
    hints: [
      { level: 1, title: 'Three phases along sorted intervals', body: '1) Append all intervals ending strictly before `newInterval[0]`; 2) merge overlapping middle intervals; 3) append trailing intervals.' },
      { level: 2, title: 'Overlap condition', body: 'An interval overlaps `newInterval` precisely while `intervals[i][0] <= newInterval[1]` (after skipping those with `end < newStart`).' },
      { level: 3, title: 'Do not re-sort', body: 'Avoid re-sorting in O(n log n); linear three-stage scan runs in O(n) since the input is already sorted.' },
    ],
    editorial: {
      approachTitle: 'Three-Stage Linear Sweep',
      summary: 'Emit intervals strictly before `newInterval`, expand `[newStart, newEnd]` across overlapping entries, then emit remaining intervals.',
      walkthroughSteps: [
        'Push while `intervals[i][1] < newInterval[0]`.',
        'While `intervals[i][0] <= newInterval[1]`, expand `newInterval` using min start & max end; then push `newInterval`.',
        'Push remaining intervals from `i` onward.',
      ],
      timeComplexity: 'O(n)',
      spaceComplexity: 'O(n)',
      commonMistakes: ['Handling empty `intervals = []` cleanly so `[newInterval]` is still emitted.'],
    },
    optimalTimeComplexity: 'O(n)',
    optimalSpaceComplexity: 'O(n)',
    timeLimitMs: 2000,
    memoryLimitKb: 262144,
    starterCode: {
      Java: `import java.util.*;

class Solution {
    public int[][] insert(int[][] intervals, int[] newInterval) {
        // Write your solution here
        return new int[0][];
    }
}`,
      'C++': `#include <vector>
#include <algorithm>
using namespace std;

class Solution {
public:
    vector<vector<int>> insert(vector<vector<int>>& intervals, vector<int>& newInterval) {
        // Write your solution here
        return {};
    }
};`,
      Python: `class Solution:
    def insert(self, intervals: list[list[int]], newInterval: list[int]) -> list[list[int]]:
        # Write your solution here
        return []`,
      JavaScript: `function insert(intervals, newInterval) {
  // Write your solution here
  return [];
}`,
    },
    driverCode: {
      Java: `
import java.io.*;
import java.util.*;
public class Main {
    public static void main(String[] args) throws Exception {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        String[] np = br.readLine().trim().split("\\\\s+");
        int[] newIv = new int[]{Integer.parseInt(np[0]), Integer.parseInt(np[1])};
        List<int[]> list = new ArrayList<>();
        String line;
        while ((line = br.readLine()) != null) {
            line = line.trim();
            if (line.isEmpty()) continue;
            String[] p = line.split("\\\\s+");
            list.add(new int[]{Integer.parseInt(p[0]), Integer.parseInt(p[1])});
        }
        int[][] out = new Solution().insert(list.toArray(new int[0][]), newIv);
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < out.length; i++) {
            if (i > 0) sb.append(",");
            sb.append("[").append(out[i][0]).append(",").append(out[i][1]).append("]");
        }
        sb.append("]");
        System.out.println(sb.toString());
    }
}`,
      'C++': `
#include <iostream>
#include <vector>
int main() {
    int ns, ne;
    std::cin >> ns >> ne;
    std::vector<int> newIv{ns, ne};
    std::vector<std::vector<int>> ivs;
    int a, b;
    while (std::cin >> a >> b) ivs.push_back({a, b});
    auto out = Solution().insert(ivs, newIv);
    std::cout << "[";
    for (size_t i = 0; i < out.size(); i++) {
        if (i) std::cout << ",";
        std::cout << "[" << out[i][0] << "," << out[i][1] << "]";
    }
    std::cout << "]\\n";
    return 0;
}`,
      Python: `
import sys
lines = [ln.strip() for ln in sys.stdin.read().splitlines() if ln.strip()]
newIv = [int(x) for x in lines[0].split()]
ivs = [[int(x) for x in ln.split()] for ln in lines[1:]]
out = Solution().insert(ivs, newIv)
print("[" + ",".join(f"[{a},{b}]" for a,b in out) + "]")`,
      JavaScript: `
const fs = require('fs');
const lines = fs.readFileSync(0, 'utf8').trim().split(/\\r?\\n/).filter(Boolean);
const newIv = lines[0].trim().split(/\\s+/).map(Number);
const ivs = lines.slice(1).map((l) => l.trim().split(/\\s+/).map(Number));
const out = insert(ivs, newIv);
console.log('[' + out.map((x) => '[' + x[0] + ',' + x[1] + ']').join(',') + ']');`,
    },
    sampleTests: [
      { orderIndex: 0, inputText: '2 5\n1 3\n6 9', expectedOutput: '[[1,5],[6,9]]' },
      { orderIndex: 1, inputText: '4 8\n1 2\n3 5\n6 7\n8 10\n12 16', expectedOutput: '[[1,2],[3,10],[12,16]]' },
    ],
    hiddenTests: [
      { orderIndex: 0, inputText: '5 7', expectedOutput: '[[5,7]]' },
      { orderIndex: 1, inputText: '0 0\n1 5', expectedOutput: '[[0,0],[1,5]]' },
    ],
  },
  {
    slug: 'longest-substring-without-repeating-characters',
    title: 'Longest Substring Without Repeating Characters',
    difficulty: 'medium',
    patterns: ['Sliding Window', 'Hash Table', 'String'],
    collection: 'core-dsa',
    estimatedMinutes: 25,
    isSystem: true,
    statementMd:
      'Given a string `s`, calculate the length of the longest contiguous substring containing no repeated characters.',
    constraints: [
      '0 <= s.length <= 5 * 10^4',
      'Characters may include printable ASCII letters, digits, symbols, and spaces.',
    ],
    examples: [
      { input: 's = "abcabcbb"', output: '3', explanation: '"abc" has length 3.' },
      { input: 's = "bbbbb"', output: '1' },
    ],
    hints: [
      { level: 1, title: 'Variable sliding window', body: 'Maintain `[left, right]` with unique characters inside the window.' },
      { level: 2, title: 'Jump left past duplicate index', body: 'Track `lastSeenIndex[ch]`. When `ch` reappears inside `[left, right]`, set `left = max(left, lastSeen[ch] + 1)`.' },
      { level: 3, title: 'Do not move left backwards', body: 'Characters seen *before* `left` must not pull `left` backwards (hence `Math.max(left, prev + 1)`).' },
    ],
    editorial: {
      approachTitle: 'Sliding Window with Last-Seen Index Jump',
      summary: 'Jump `left` directly past the previous occurrence of any duplicate character inside the active window.',
      walkthroughSteps: [
        'Initialize array/map `lastSeen` and `left = 0`, `best = 0`.',
        'For each `right`: if `lastSeen[s[right]] >= left`, advance `left = lastSeen[s[right]] + 1`.',
        'Record `lastSeen[s[right]] = right` and update `best = max(best, right - left + 1)`.',
      ],
      timeComplexity: 'O(n)',
      spaceComplexity: 'O(min(n, charset))',
      commonMistakes: ['Updating `left = lastSeen[ch] + 1` without checking whether `lastSeen[ch] >= left` (e.g. `"abba"`).'],
    },
    optimalTimeComplexity: 'O(n)',
    optimalSpaceComplexity: 'O(min(n, k))',
    timeLimitMs: 2000,
    memoryLimitKb: 262144,
    starterCode: {
      Java: `import java.util.*;

class Solution {
    public int lengthOfLongestSubstring(String s) {
        // Write your solution here
        return 0;
    }
}`,
      'C++': `#include <string>
#include <vector>
using namespace std;

class Solution {
public:
    int lengthOfLongestSubstring(string s) {
        // Write your solution here
        return 0;
    }
};`,
      Python: `class Solution:
    def lengthOfLongestSubstring(self, s: str) -> int:
        # Write your solution here
        return 0`,
      JavaScript: `function lengthOfLongestSubstring(s) {
  // Write your solution here
  return 0;
}`,
    },
    driverCode: {
      Java: `
import java.io.*;
public class Main {
    public static void main(String[] args) throws Exception {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        String s = br.readLine();
        if (s == null) s = "";
        System.out.println(new Solution().lengthOfLongestSubstring(s));
    }
}`,
      'C++': `
#include <iostream>
#include <string>
int main() {
    std::string s;
    std::getline(std::cin, s);
    std::cout << Solution().lengthOfLongestSubstring(s) << "\\n";
    return 0;
}`,
      Python: `
import sys
s = sys.stdin.read().rstrip('\\r\\n')
print(Solution().lengthOfLongestSubstring(s))`,
      JavaScript: `
const fs = require('fs');
const s = fs.readFileSync(0, 'utf8').replace(/\\r?\\n$/, '');
console.log(lengthOfLongestSubstring(s));`,
    },
    sampleTests: [
      { orderIndex: 0, inputText: 'abcabcbb', expectedOutput: '3' },
      { orderIndex: 1, inputText: 'pwwkew', expectedOutput: '3' },
    ],
    hiddenTests: [
      { orderIndex: 0, inputText: 'abba', expectedOutput: '2' },
      { orderIndex: 1, inputText: '', expectedOutput: '0' },
      { orderIndex: 2, inputText: 'dvdf', expectedOutput: '3' },
    ],
  },
  {
    slug: 'container-with-most-water',
    title: 'Container With Most Water',
    difficulty: 'medium',
    patterns: ['Two Pointers', 'Greedy', 'Array'],
    collection: 'core-dsa',
    estimatedMinutes: 20,
    isSystem: true,
    statementMd:
      'Given an array `height` of length `n` representing vertical lines at indices `0 .. n - 1`, select two distinct lines `(i, j)` that hold the largest area `min(height[i], height[j]) * (j - i)`.',
    constraints: [
      '2 <= height.length <= 10^5',
      '0 <= height[i] <= 10^4',
    ],
    examples: [
      { input: 'height = [1, 8, 6, 2, 5, 4, 8, 3, 7]', output: '49' },
      { input: 'height = [1, 1]', output: '1' },
    ],
    hints: [
      { level: 1, title: 'Start at maximum width', body: 'Place pointers at `left = 0` and `right = n - 1` where horizontal distance is greatest.' },
      { level: 2, title: 'Which side must move?', body: 'Moving the taller line inward can only shrink width while keeping height bounded by the shorter wall.' },
      { level: 3, title: 'Advance the shorter pointer', body: 'Compute area, then move whichever pointer currently has the smaller height.' },
    ],
    editorial: {
      approachTitle: 'Greedy Shrinking Window',
      summary: 'Discard the shorter limiting boundary at each step because no narrower partner with that boundary can exceed current area.',
      walkthroughSteps: [
        'Start `l = 0, r = n - 1, best = 0`.',
        'While `l < r`: update `best = max(best, min(h[l], h[r]) * (r - l))`.',
        'If `h[l] <= h[r]`, `l++`; else `r--`.',
      ],
      timeComplexity: 'O(n)',
      spaceComplexity: 'O(1)',
      commonMistakes: ['Checking all pairs in O(n^2) instead of proving the shorter-side elimination property.'],
    },
    optimalTimeComplexity: 'O(n)',
    optimalSpaceComplexity: 'O(1)',
    timeLimitMs: 2000,
    memoryLimitKb: 262144,
    starterCode: {
      Java: `class Solution {
    public int maxArea(int[] height) {
        // Write your solution here
        return 0;
    }
}`,
      'C++': `#include <vector>
using namespace std;

class Solution {
public:
    int maxArea(vector<int>& height) {
        // Write your solution here
        return 0;
    }
};`,
      Python: `class Solution:
    def maxArea(self, height: list[int]) -> int:
        # Write your solution here
        return 0`,
      JavaScript: `function maxArea(height) {
  // Write your solution here
  return 0;
}`,
    },
    driverCode: {
      Java: `
import java.io.*;
public class Main {
    public static void main(String[] args) throws Exception {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        String[] parts = br.readLine().trim().split("\\\\s+");
        int[] h = new int[parts.length];
        for (int i = 0; i < parts.length; i++) h[i] = Integer.parseInt(parts[i]);
        System.out.println(new Solution().maxArea(h));
    }
}`,
      'C++': `
#include <iostream>
#include <sstream>
#include <string>
int main() {
    std::string line;
    std::getline(std::cin, line);
    std::istringstream iss(line);
    std::vector<int> h;
    int x;
    while (iss >> x) h.push_back(x);
    std::cout << Solution().maxArea(h) << "\\n";
    return 0;
}`,
      Python: `
import sys
h = [int(x) for x in sys.stdin.read().split()]
print(Solution().maxArea(h))`,
      JavaScript: `
const fs = require('fs');
const h = fs.readFileSync(0, 'utf8').trim().split(/\\s+/).map(Number);
console.log(maxArea(h));`,
    },
    sampleTests: [
      { orderIndex: 0, inputText: '1 8 6 2 5 4 8 3 7', expectedOutput: '49' },
      { orderIndex: 1, inputText: '1 1', expectedOutput: '1' },
    ],
    hiddenTests: [
      { orderIndex: 0, inputText: '4 3 2 1 4', expectedOutput: '16' },
      { orderIndex: 1, inputText: '1 2 1', expectedOutput: '2' },
    ],
  },
  {
    slug: 'top-k-frequent-elements',
    title: 'Top K Frequent Elements',
    difficulty: 'medium',
    patterns: ['Heap / Priority Queue', 'Hash Table', 'Bucket Sort'],
    collection: 'core-dsa',
    estimatedMinutes: 25,
    isSystem: true,
    statementMd:
      'Given an integer array `nums` and an integer `k`, return the `k` most frequent elements. You may assume the top `k` frequent set is unique.',
    constraints: [
      '1 <= nums.length <= 10^5',
      '1 <= k <= number of distinct values in nums',
    ],
    examples: [
      { input: 'nums = [1, 1, 1, 2, 2, 3], k = 2', output: '[1,2]' },
      { input: 'nums = [1], k = 1', output: '[1]' },
    ],
    hints: [
      { level: 1, title: 'Count frequencies first', body: 'Build a frequency map `value -> count` in O(n).' },
      { level: 2, title: 'Option A: Min-Heap of size k', body: 'Keep a min-heap ordered by count; evict the smallest entry whenever heap size exceeds `k` (`O(n log k)`).' },
      { level: 3, title: 'Option B: Frequency Buckets', body: 'Since frequencies cannot exceed `n`, index `buckets[count]` lists and walk from `n` down to `1` in `O(n)` time.' },
    ],
    editorial: {
      approachTitle: 'Frequency Map + Bucket Sort or Bounded Min-Heap',
      summary: 'Aggregate counts in a HashMap, then use frequency buckets (`O(n)`) or a k-bounded min-heap (`O(n log k)`).',
      walkthroughSteps: [
        'Compute `freq` map of element counts.',
        'Maintain `PriorityQueue<Integer>` min-heap of size `<= k` ordered by `freq.get(a) - freq.get(b)`, or distribute into `buckets[freq]`.',
        'Extract `k` elements.',
      ],
      timeComplexity: 'O(n) with buckets / O(n log k) with heap',
      spaceComplexity: 'O(n)',
      commonMistakes: ['Using a max-heap over all distinct elements when `k << n`, degrading to `O(n log n)`.'],
    },
    optimalTimeComplexity: 'O(n)',
    optimalSpaceComplexity: 'O(n)',
    timeLimitMs: 2000,
    memoryLimitKb: 262144,
    starterCode: {
      Java: `import java.util.*;

class Solution {
    public int[] topKFrequent(int[] nums, int k) {
        // Write your solution here
        return new int[0];
    }
}`,
      'C++': `#include <vector>
#include <unordered_map>
#include <queue>
using namespace std;

class Solution {
public:
    vector<int> topKFrequent(vector<int>& nums, int k) {
        // Write your solution here
        return {};
    }
};`,
      Python: `class Solution:
    def topKFrequent(self, nums: list[int], k: int) -> list[int]:
        # Write your solution here
        return []`,
      JavaScript: `function topKFrequent(nums, k) {
  // Write your solution here
  return [];
}`,
    },
    driverCode: {
      Java: `
import java.io.*;
import java.util.*;
public class Main {
    public static void main(String[] args) throws Exception {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        String[] parts = br.readLine().trim().split("\\\\s+");
        int k = Integer.parseInt(br.readLine().trim());
        int[] nums = new int[parts.length];
        for (int i = 0; i < parts.length; i++) nums[i] = Integer.parseInt(parts[i]);
        int[] ans = new Solution().topKFrequent(nums, k);
        Arrays.sort(ans);
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < ans.length; i++) {
            if (i > 0) sb.append(",");
            sb.append(ans[i]);
        }
        sb.append("]");
        System.out.println(sb.toString());
    }
}`,
      'C++': `
#include <iostream>
#include <sstream>
#include <string>
#include <algorithm>
int main() {
    std::string line1, line2;
    std::getline(std::cin, line1);
    std::getline(std::cin, line2);
    std::istringstream iss(line1);
    std::vector<int> nums;
    int x;
    while (iss >> x) nums.push_back(x);
    auto ans = Solution().topKFrequent(nums, std::stoi(line2));
    std::sort(ans.begin(), ans.end());
    std::cout << "[";
    for (size_t i = 0; i < ans.size(); i++) {
        if (i) std::cout << ",";
        std::cout << ans[i];
    }
    std::cout << "]\\n";
    return 0;
}`,
      Python: `
import sys
lines = sys.stdin.read().strip().splitlines()
nums = [int(x) for x in lines[0].split()]
k = int(lines[1].strip())
ans = sorted(Solution().topKFrequent(nums, k))
print("[" + ",".join(str(x) for x in ans) + "]")`,
      JavaScript: `
const fs = require('fs');
const lines = fs.readFileSync(0, 'utf8').trim().split(/\\r?\\n/);
const nums = lines[0].trim().split(/\\s+/).map(Number);
const k = Number(lines[1].trim());
const ans = topKFrequent(nums, k).slice().sort((a,b) => a-b);
console.log('[' + ans.join(',') + ']');`,
    },
    sampleTests: [
      { orderIndex: 0, inputText: '1 1 1 2 2 3\n2', expectedOutput: '[1,2]' },
      { orderIndex: 1, inputText: '1\n1', expectedOutput: '[1]' },
    ],
    hiddenTests: [
      { orderIndex: 0, inputText: '4 1 -1 2 -1 2 3\n2', expectedOutput: '[-1,2]' },
      { orderIndex: 1, inputText: '5 5 5 2 2 9\n1', expectedOutput: '[5]' },
    ],
  },
  {
    slug: 'coin-change',
    title: 'Coin Change',
    difficulty: 'medium',
    patterns: ['Dynamic Programming', 'BFS'],
    collection: 'core-dsa',
    estimatedMinutes: 30,
    isSystem: true,
    statementMd:
      'Given an array of distinct positive coin denominations `coins` and a non-negative integer `amount`, calculate the fewest coins required to sum exactly to `amount`, assuming infinite supply of each coin. Return `-1` if `amount` cannot be formed.',
    constraints: [
      '1 <= coins.length <= 12',
      '1 <= coins[i] <= 2^31 - 1',
      '0 <= amount <= 10^4',
    ],
    examples: [
      { input: 'coins = [1, 2, 5], amount = 11', output: '3', explanation: '5 + 5 + 1 = 11.' },
      { input: 'coins = [2], amount = 3', output: '-1' },
    ],
    hints: [
      { level: 1, title: 'Why greedy fails', body: 'Pick-largest-coin greedily fails on `coins = [1, 3, 4]`, `amount = 6` (3+3 takes 2 coins vs 4+1+1 taking 3).' },
      { level: 2, title: 'Define 1D DP subproblem', body: 'Let `dp[a]` be minimum coins to make value `a`, initialized to `amount + 1` sentinel except `dp[0] = 0`.' },
      { level: 3, title: 'Transition across denominations', body: 'For each `a` from `1..amount`, try each `coin <= a`: `dp[a] = min(dp[a], dp[a - coin] + 1)`.' },
    ],
    editorial: {
      approachTitle: 'Bottom-Up Unbounded Knapsack DP',
      summary: 'Compute minimum coins needed for every sub-amount `0 .. amount` iteratively.',
      walkthroughSteps: [
        'Create `dp` of size `amount + 1` filled with `amount + 1`; set `dp[0] = 0`.',
        'For `a = 1..amount`: for each `c` in `coins`, if `c <= a`, `dp[a] = min(dp[a], dp[a - c] + 1)`.',
        'Return `dp[amount] > amount ? -1 : dp[amount]`.',
      ],
      timeComplexity: 'O(amount * coins.length)',
      spaceComplexity: 'O(amount)',
      commonMistakes: ['Using `Integer.MAX_VALUE` directly as sentinel without preventing `+ 1` integer overflow in Java/C++.'],
    },
    optimalTimeComplexity: 'O(amount * len(coins))',
    optimalSpaceComplexity: 'O(amount)',
    timeLimitMs: 2000,
    memoryLimitKb: 262144,
    starterCode: {
      Java: `import java.util.*;

class Solution {
    public int coinChange(int[] coins, int amount) {
        // Write your solution here
        return -1;
    }
}`,
      'C++': `#include <vector>
#include <algorithm>
using namespace std;

class Solution {
public:
    int coinChange(vector<int>& coins, int amount) {
        // Write your solution here
        return -1;
    }
};`,
      Python: `class Solution:
    def coinChange(self, coins: list[int], amount: int) -> int:
        # Write your solution here
        return -1`,
      JavaScript: `function coinChange(coins, amount) {
  // Write your solution here
  return -1;
}`,
    },
    driverCode: {
      Java: `
import java.io.*;
public class Main {
    public static void main(String[] args) throws Exception {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        String[] parts = br.readLine().trim().split("\\\\s+");
        int amount = Integer.parseInt(br.readLine().trim());
        int[] coins = new int[parts.length];
        for (int i = 0; i < parts.length; i++) coins[i] = Integer.parseInt(parts[i]);
        System.out.println(new Solution().coinChange(coins, amount));
    }
}`,
      'C++': `
#include <iostream>
#include <sstream>
#include <string>
int main() {
    std::string line1, line2;
    std::getline(std::cin, line1);
    std::getline(std::cin, line2);
    std::istringstream iss(line1);
    std::vector<int> coins;
    int x;
    while (iss >> x) coins.push_back(x);
    std::cout << Solution().coinChange(coins, std::stoi(line2)) << "\\n";
    return 0;
}`,
      Python: `
import sys
lines = sys.stdin.read().strip().splitlines()
coins = [int(x) for x in lines[0].split()]
amount = int(lines[1].strip())
print(Solution().coinChange(coins, amount))`,
      JavaScript: `
const fs = require('fs');
const lines = fs.readFileSync(0, 'utf8').trim().split(/\\r?\\n/);
const coins = lines[0].trim().split(/\\s+/).map(Number);
console.log(coinChange(coins, Number(lines[1].trim())));`,
    },
    sampleTests: [
      { orderIndex: 0, inputText: '1 2 5\n11', expectedOutput: '3' },
      { orderIndex: 1, inputText: '2\n3', expectedOutput: '-1' },
    ],
    hiddenTests: [
      { orderIndex: 0, inputText: '1\n0', expectedOutput: '0' },
      { orderIndex: 1, inputText: '1 3 4\n6', expectedOutput: '2' },
    ],
  },
  {
    slug: 'course-schedule',
    title: 'Course Schedule',
    difficulty: 'medium',
    patterns: ['Graph', 'Topological Sort', 'BFS'],
    collection: 'core-dsa',
    estimatedMinutes: 30,
    isSystem: true,
    statementMd:
      'There are `numCourses` courses labeled `0` to `numCourses - 1` and a list of prerequisite pairs `[course, prereq]` meaning `prereq` must be completed before `course`. Return `true` if all courses can be finished without encountering a prerequisite cycle.',
    constraints: [
      '1 <= numCourses <= 2000',
      '0 <= prerequisites.length <= 5000',
      'All prerequisite pairs are distinct.',
    ],
    examples: [
      { input: 'numCourses = 2, prerequisites = [[1,0]]', output: 'true' },
      { input: 'numCourses = 2, prerequisites = [[1,0],[0,1]]', output: 'false', explanation: 'Cycle 0 -> 1 -> 0 blocks completion.' },
    ],
    hints: [
      { level: 1, title: 'Model as a directed graph', body: 'Each `[a, b]` pair is a directed edge `b -> a` (b unlocks a). Can the directed graph be topologically ordered?' },
      { level: 2, title: "Kahn's BFS indegree algorithm", body: 'Track `indegree[v]`. Enqueue every node with `indegree == 0` and decrement neighbors upon popping.' },
      { level: 3, title: 'Cycle detection check', body: 'Count popped courses; if `visited == numCourses`, the graph is a DAG (return `true`).' },
    ],
    editorial: {
      approachTitle: "Kahn's Topological Sort (BFS)",
      summary: 'Peel zero-indegree nodes iteratively via a queue; any nodes trapped with positive indegree belong to or depend on a cycle.',
      walkthroughSteps: [
        'Build adjacency list `b -> a` and `indegree[a]++` for each pair.',
        'Seed queue with all nodes having `indegree == 0`.',
        'Pop node `u`, increment `taken`, decrement neighbors `v`; push `v` if `indegree[v] == 0`.',
        'Return `taken == numCourses`.',
      ],
      timeComplexity: 'O(V + E)',
      spaceComplexity: 'O(V + E)',
      commonMistakes: ['Reversing edge direction in DFS or skipping disconnected graph components.'],
    },
    optimalTimeComplexity: 'O(V + E)',
    optimalSpaceComplexity: 'O(V + E)',
    timeLimitMs: 2000,
    memoryLimitKb: 262144,
    starterCode: {
      Java: `import java.util.*;

class Solution {
    public boolean canFinish(int numCourses, int[][] prerequisites) {
        // Write your solution here
        return false;
    }
}`,
      'C++': `#include <vector>
#include <queue>
using namespace std;

class Solution {
public:
    bool canFinish(int numCourses, vector<vector<int>>& prerequisites) {
        // Write your solution here
        return false;
    }
};`,
      Python: `from collections import deque

class Solution:
    def canFinish(self, numCourses: int, prerequisites: list[list[int]]) -> bool:
        # Write your solution here
        return False`,
      JavaScript: `function canFinish(numCourses, prerequisites) {
  // Write your solution here
  return false;
}`,
    },
    driverCode: {
      Java: `
import java.io.*;
import java.util.*;
public class Main {
    public static void main(String[] args) throws Exception {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        int n = Integer.parseInt(br.readLine().trim());
        List<int[]> edges = new ArrayList<>();
        String line;
        while ((line = br.readLine()) != null) {
            line = line.trim();
            if (line.isEmpty()) continue;
            String[] p = line.split("\\\\s+");
            edges.add(new int[]{Integer.parseInt(p[0]), Integer.parseInt(p[1])});
        }
        System.out.println(new Solution().canFinish(n, edges.toArray(new int[0][])) ? "true" : "false");
    }
}`,
      'C++': `
#include <iostream>
#include <vector>
int main() {
    int n;
    std::cin >> n;
    std::vector<std::vector<int>> edges;
    int a, b;
    while (std::cin >> a >> b) edges.push_back({a, b});
    std::cout << (Solution().canFinish(n, edges) ? "true" : "false") << "\\n";
    return 0;
}`,
      Python: `
import sys
lines = [ln.strip() for ln in sys.stdin.read().splitlines() if ln.strip()]
n = int(lines[0])
edges = [[int(x) for x in ln.split()] for ln in lines[1:]]
print("true" if Solution().canFinish(n, edges) else "false")`,
      JavaScript: `
const fs = require('fs');
const lines = fs.readFileSync(0, 'utf8').trim().split(/\\r?\\n/).filter(Boolean);
const n = Number(lines[0]);
const edges = lines.slice(1).map((l) => l.trim().split(/\\s+/).map(Number));
console.log(canFinish(n, edges) ? 'true' : 'false');`,
    },
    sampleTests: [
      { orderIndex: 0, inputText: '2\n1 0', expectedOutput: 'true' },
      { orderIndex: 1, inputText: '2\n1 0\n0 1', expectedOutput: 'false' },
    ],
    hiddenTests: [
      { orderIndex: 0, inputText: '4\n1 0\n2 0\n3 1\n3 2', expectedOutput: 'true' },
      { orderIndex: 1, inputText: '3\n0 1\n1 2\n2 0', expectedOutput: 'false' },
    ],
  },
]
